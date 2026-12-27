import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { User } from '../database/types.js';
import { AppError } from '../errors.js';
import { signAccessToken } from '../lib/jwt.js';
import { requireUser, type AuthedRequest } from '../middleware/auth.js';
import {
  disableTwoFactor,
  enableTwoFactor,
  getTwoFactorStatus,
  replaceRecoveryCodes,
  startTwoFactorSetup,
} from '../services/twoFactorService.js';
import { getUserById } from '../services/userService.js';

// Mount before a broader /auth router: app.use('/auth/2fa', twoFactorRouter).
const router = Router();
router.use(requireUser);

const passwordSchema = z.object({ password: z.string().min(1).max(200) });
const codeSchema = z.object({ code: z.string().min(1).max(100) });

/** Loads the full user, with the 2FA columns that must never be on `req.user` or in a response. */
const withUser =
  (handler: (user: User, req: Request, res: Response) => Promise<void>) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = await getUserById((req as AuthedRequest).user.id);
      if (!user) throw new AppError('Unauthorized', 401);
      await handler(user, req, res);
    } catch (err) {
      next(err);
    }
  };

router.get(
  '/',
  withUser(async (user, _req, res) => {
    res.json(getTwoFactorStatus(user));
  }),
);

router.post(
  '/setup',
  withUser(async (user, req, res) => {
    const { password } = passwordSchema.parse(req.body);
    res.json(await startTwoFactorSetup(user, password));
  }),
);

router.post(
  '/enable',
  withUser(async (user, req, res) => {
    const { code } = codeSchema.parse(req.body);
    const { recoveryCodes, tokenVersion } = await enableTwoFactor(user, code);
    // The caller's own token has just stopped working too.
    const token = await signAccessToken({ sub: user.id, version: tokenVersion });
    res.json({ token, recoveryCodes });
  }),
);

router.post(
  '/recovery-codes',
  withUser(async (user, req, res) => {
    const { code } = codeSchema.parse(req.body);
    res.json({ recoveryCodes: await replaceRecoveryCodes(user, code) });
  }),
);

router.post(
  '/disable',
  withUser(async (user, req, res) => {
    const { code } = codeSchema.parse(req.body);
    await disableTwoFactor(user, code);
    res.status(204).send();
  }),
);

export default router;
