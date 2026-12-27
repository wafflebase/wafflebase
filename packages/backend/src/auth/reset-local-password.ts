import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { LOCAL_AUTH_PROVIDER } from './local-login.service';
import { hashPassword } from './password-hash';

/**
 * `node dist/auth/reset-local-password.js <email>`: give a local account a new
 * random password and print it. There is no mail sender to send a reset link
 * with, so the operator runs this inside the backend container.
 *
 * Sessions already issued stay valid until they expire.
 */
async function main(): Promise<void> {
  const email = process.argv[2]?.trim();
  if (!email) {
    throw new Error('usage: node dist/auth/reset-local-password.js <email>');
  }
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findFirst({
      where: {
        email: { equals: email, mode: 'insensitive' },
        authProvider: LOCAL_AUTH_PROVIDER,
      },
      select: { id: true },
    });
    if (!user) throw new Error(`no password account for ${email}`);
    const password = randomBytes(15).toString('base64url');
    const passwordHash = await hashPassword(password);
    await prisma.localCredential.upsert({
      where: { userId: user.id },
      create: { userId: user.id, passwordHash },
      update: { passwordHash },
    });
    console.log(`New password for ${email}: ${password}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
