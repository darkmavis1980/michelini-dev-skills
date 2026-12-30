// Google's rules for a custom button: its own "G" in the standard colours on white, never on its own as "Google",
// and at least as prominent as other third-party options.
// https://developers.google.com/identity/branding-guidelines
interface Props {
  /** Path in the app to open after signing in. */
  next?: string;
  label?: 'Sign in with Google' | 'Sign up with Google' | 'Continue with Google';
}

/** A link and not a fetch: the browser itself has to go to Google and come back with the session cookie. */
export function GoogleSignInButton({ next, label = 'Sign in with Google' }: Props) {
  const query = next ? `?${new URLSearchParams({ next })}` : '';
  return (
    <a
      href={`/api/auth/google/start${query}`}
      className="inline-flex h-10 items-center justify-center gap-2.5 rounded-md border border-[#747775] bg-white px-3 text-sm font-medium text-[#1f1f1f] hover:bg-[#f7f8f8] focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
        <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.71-1.57 2.68-3.9 2.68-6.62Z" />
        <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z" />
        <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33Z" />
        <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.47.9 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z" />
      </svg>
      {label}
    </a>
  );
}
