import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';

/** OWASP baseline for Argon2id. */
const OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
} as const;

/**
 * A precomputed hash verified against when the username does not exist, so a
 * failed lookup costs the same as a wrong password. Without this, response
 * timing enumerates valid usernames.
 */
const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$xP56BwuIAqKs72YancBkvQ$yIiYdAjkgX7Faf1yFCkJbW4RPAgqXk3DPhE+66A/Csk';

@Injectable()
export class PasswordService {
  hash(plain: string): Promise<string> {
    return argon2.hash(plain, OPTIONS);
  }

  async verify(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      // A malformed stored hash must fail closed, not throw a 500 that tells
      // the caller this account exists.
      return false;
    }
  }

  /** Burns equivalent CPU for an unknown username. The result is discarded. */
  async burn(plain: string): Promise<void> {
    await this.verify(DUMMY_HASH, plain);
  }

  /** Generates a readable temporary password for admin-issued resets. */
  generateTemporary(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const bytes = new Uint8Array(12);
    globalThis.crypto.getRandomValues(bytes);
    const body = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    // Guarantees the generated value satisfies passwordSchema.
    return `Tmp${body}7`;
  }
}
