#!/usr/bin/env node
// PreToolUse hook for Read, Edit, Grep and Bash. Stops Claude from reading .env files.
//
// Protected: `.env` and `.env.<anything>`, in any folder, except the names in SAFE_SUFFIXES,
// which are normally committed and hold no real secrets.
//
// In Bash, a command that names a protected file is blocked unless it is known not to print the
// content (ls, test, rm, `cp .env.sample .env`, `echo X=1 >> .env`, `node --env-file=.env` ...).
//
// Exit 2 blocks the call and sends stderr to Claude. Bad input exits 0 so a broken guard never
// blocks normal work. This is a guardrail against mistakes, not a security boundary.

import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const SAFE_SUFFIXES = /\.(?:sample|example|template|dist|defaults|docker)$/i;

const isProtected = (name) => /^\.env(?:\.|$)/i.test(name) && !SAFE_SUFFIXES.test(name);

// Finds a protected file name anywhere in a string: a path, a glob, `HEAD:.env`, `open('.env')`.
// `process.env` and `.envrc` don't match, and neither does a `.env/` folder (Python virtualenv).
function mentionsEnv(text) {
  for (const m of text.matchAll(/(?<=^|[\s'"`(){},;:=@/<>|&])\.env(?:\.[\w-]+)*/gi)) {
    const next = text[m.index + m[0].length] ?? '';
    if (!/[\w/-]/.test(next) && isProtected(m[0])) return true;
  }
  // Globs such as `.e*` or `.en?`. A bare `*` doesn't match dotfiles.
  const base = text.split('/').pop();
  if (/^\.[^\s]*[*?[]/.test(base) && !/^\.env\./i.test(base)) {
    try {
      const re = base.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
      return ['.env', '.env.local', '.env.production'].some((n) => new RegExp(`^${re}$`, 'i').test(n));
    } catch {
      return false;
    }
  }
  return false;
}

function isEnvPath(file, cwd) {
  if (typeof file !== 'string') return false;
  if (isProtected(path.basename(file))) return true;
  try {
    return isProtected(path.basename(realpathSync(path.resolve(cwd, file)))); // symlinks
  } catch {
    return false;
  }
}

// Text written by `cat <<EOF` or `tee <<EOF` is data, not commands. Other heredocs
// (`python3 <<EOF`) can read files, so they are kept.
const dropHeredocText = (cmd) =>
  cmd.replace(
    /(\b(?:cat|tee)\b[^\n;|&]*)<<-?\s*(['"]?)(\w+)\2([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\3(?=\s|\)|$)/g,
    '$1$4\n',
  );

// Splits a command line into simple commands: { words, inputs } where inputs are `< file` targets.
// Targets of `>` and `>>` are dropped, because writing doesn't reveal the content.
function parse(cmd) {
  const segments = [];
  let seg = { words: [], inputs: [] };
  let word = null;
  let redirect = null;

  const endWord = () => {
    if (word === null) return;
    if (redirect === '<') seg.inputs.push(word);
    else if (redirect !== '>') seg.words.push(word);
    word = redirect = null;
  };
  const endSegment = () => {
    endWord();
    redirect = null;
    if (seg.words.length || seg.inputs.length) segments.push(seg);
    seg = { words: [], inputs: [] };
  };

  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (c === '\\') {
      i++;
      if (cmd[i] !== '\n') word = (word ?? '') + (cmd[i] ?? '');
    } else if (c === "'") {
      const end = cmd.indexOf("'", i + 1);
      word = (word ?? '') + cmd.slice(i + 1, end < 0 ? undefined : end);
      i = end < 0 ? cmd.length : end;
    } else if (c === '"') {
      word ??= '';
      for (i++; i < cmd.length && cmd[i] !== '"'; i++) {
        if (cmd[i] === '\\' && /["\\$`]/.test(cmd[i + 1] ?? '')) i++;
        word += cmd[i];
      }
    } else if (c === '#' && word === null) {
      while (i + 1 < cmd.length && cmd[i + 1] !== '\n') i++;
    } else if (c === '<' || c === '>') {
      if (/^\d+$/.test(word ?? '')) word = null; // the 2 in 2>file
      endWord();
      let n = 1;
      while (cmd[i + 1] === c) {
        i++;
        n++;
      }
      if (cmd[i + 1] === '&' || cmd[i + 1] === '|') i++;
      redirect = c === '<' && n > 1 ? null : c;
    } else if (/[;|&\n()`]/.test(c)) {
      if (c === '&' && cmd[i + 1] === '>') continue; // &>file
      endSegment();
    } else if (/\s/.test(c)) {
      endWord();
    } else {
      word = (word ?? '') + c;
    }
  }
  endSegment();
  return segments;
}

const PREFIXES = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', 'sudo', 'time', 'command', 'exec', 'nohup']);
// These never print the content of a file they are given.
const HARMLESS = new Set([
  'ls', 'test', '[', '[[', 'stat', 'touch', 'rm', 'chmod', 'chown', 'echo', 'printf',
  'tee', 'cd', 'mkdir', 'basename', 'dirname', 'realpath', 'readlink', 'wc', 'du',
]);
const PATTERN_FIRST = new Set(['grep', 'egrep', 'fgrep', 'rg', 'sed', 'awk']);

function segmentReadsEnv({ words, inputs }) {
  if (inputs.some(mentionsEnv)) return true;

  let i = 0;
  let assignsEnv = false;
  for (; i < words.length; i++) {
    if (/^[A-Za-z_]\w*=/.test(words[i])) assignsEnv ||= mentionsEnv(words[i]);
    else if (!PREFIXES.has(words[i])) break;
  }
  // `F=.env` alone is usually followed by `cat $F`. `ENV_FILE=.env npm start` is fine.
  if (i >= words.length) return assignsEnv;
  if (mentionsEnv(words[i])) return true;

  const name = path.basename(words[i]);
  let args = words.slice(i + 1);

  // Loading the file into a program doesn't print it. Neither does excluding it.
  args = args.filter(
    (a, n) => !/^--(?:env-file(?:-if-exists)?|exclude)(?:=|$)/.test(a) && !/^--(?:env-file(?:-if-exists)?|exclude)$/.test(args[n - 1] ?? ''),
  );

  if (PATTERN_FIRST.has(name) && !args.some((a) => /^(?:-[a-zA-Z]*[ef]|--(?:regexp|expression|file)\b)/.test(a))) {
    const pattern = args.findIndex((a) => !a.startsWith('-'));
    if (pattern >= 0) args.splice(pattern, 1);
  }
  if (!args.some(mentionsEnv)) return false;

  if (HARMLESS.has(name)) return false;
  if (name === 'cp' || name === 'mv') return args.slice(0, -1).some(mentionsEnv);
  if (name === 'find') return args.some((a) => /^-(?:exec|ok)/.test(a));
  if (name === 'gh') return !['pr', 'issue'].includes(args[0]);
  if (name === 'git') {
    return args.some((a) => /^(?:show|diff|blame|annotate|grep|cat-file|archive|-p|-u|--patch)$/.test(a));
  }
  return true;
}

function commandReadsEnv(raw) {
  const cmd = dropHeredocText(raw);
  const segments = parse(cmd);
  // Substitutions inside double quotes are part of a word, so check them separately.
  for (const m of cmd.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) segments.push(...parse(m[1] ?? m[2]));
  if (segments.some(segmentReadsEnv)) return true;
  // `find . -name .env | xargs cat`
  return (
    segments.some((s) => s.words.includes('xargs')) &&
    segments.some((s) => /^(?:find|ls|echo|printf|git)$/.test(s.words[0]) && s.words.some(mentionsEnv))
  );
}

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}

const { tool_name: tool, tool_input: args = {} } = input ?? {};
const cwd = input?.cwd || process.cwd();

let blocked = false;
if (tool === 'Read' || tool === 'Edit' || tool === 'MultiEdit') {
  blocked = isEnvPath(args.file_path, cwd);
} else if (tool === 'Grep') {
  blocked = isEnvPath(args.path, cwd) || (typeof args.glob === 'string' && mentionsEnv(args.glob));
} else if (tool === 'Bash' && typeof args.command === 'string') {
  blocked = commandReadsEnv(args.command);
}

if (blocked) {
  process.stderr.write(
    'Blocked by the security plugin: this would read a .env file, which can hold real secrets.\n' +
      'Do not look for another way to read it. For the variable names, read .env.sample / .env.example or search ' +
      'the code for process.env. If you need something from the file itself, ask the user.\n',
  );
  process.exit(2);
}
process.exit(0);
