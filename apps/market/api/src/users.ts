/**
 * Market user store: file-backed accounts, scrypt password hashing,
 * HMAC-signed sessions and an AES-256-GCM vault for registry API keys.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export interface MarketUserPublisher {
  readonly slug: string;
  readonly name: string;
  readonly keyId: string;
  readonly keyEncrypted: string;
  readonly createdAt: string;
}

export interface MarketUser {
  readonly id: string;
  readonly username: string;
  readonly passwordHash: string;
  readonly email?: string;
  readonly emailVerified: boolean;
  readonly createdAt: string;
  readonly publisher?: MarketUserPublisher;
}

interface UsersFile {
  readonly schemaVersion: 1;
  users: Record<string, MarketUser>;
}

export class MarketAuthError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "MarketAuthError";
    this.code = code;
  }
}

export class UserStore {
  private readonly filePath: string;
  private readonly secret: string;
  private users: Record<string, MarketUser>;

  constructor(dataDir: string, secret: string) {
    this.secret = secret;
    this.filePath = join(dataDir, "users.json");
    mkdirSync(dataDir, { recursive: true });
    this.users = this.load();
  }

  private load(): Record<string, MarketUser> {
    if (!existsSync(this.filePath)) return {};
    const raw = JSON.parse(readFileSync(this.filePath, "utf8")) as UsersFile;
    return raw.users ?? {};
  }

  private save(): void {
    const file: UsersFile = { schemaVersion: 1, users: this.users };
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(file, null, 2), "utf8");
    renameSync(tmp, this.filePath);
  }

  // ------------------------------------------------------------- passwords

  private async hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16);
    const hash = await scrypt(password, salt, 64);
    return `${salt.toString("hex")}:${hash.toString("hex")}`;
  }

  private async verifyPassword(password: string, stored: string): Promise<boolean> {
    const [saltHex, hashHex] = stored.split(":");
    if (!saltHex || !hashHex) return false;
    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(hashHex, "hex");
    const actual = await scrypt(password, salt, expected.byteLength);
    if (actual.byteLength !== expected.byteLength) return false;
    return timingSafeEqual(actual, expected);
  }

  // ------------------------------------------------------------- accounts

  async register(
    username: string,
    password: string,
    email?: string,
  ): Promise<MarketUser> {
    const normalized = username.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(normalized)) {
      throw new MarketAuthError(
        "username_invalid",
        "Username must be 3-32 chars of [a-z0-9._-].",
      );
    }
    if (password.length < 8) {
      throw new MarketAuthError("password_weak", "Password must be at least 8 characters.");
    }
    if (this.users[normalized]) {
      throw new MarketAuthError("username_taken", "Username is already taken.");
    }
    const user: MarketUser = {
      id: `u_${randomBytes(12).toString("hex")}`,
      username: normalized,
      passwordHash: await this.hashPassword(password),
      email: email?.trim() || undefined,
      emailVerified: false,
      createdAt: new Date().toISOString(),
    };
    this.users = { ...this.users, [normalized]: user };
    this.save();
    return user;
  }

  async authenticate(username: string, password: string): Promise<MarketUser> {
    const normalized = username.trim().toLowerCase();
    const user = this.users[normalized];
    if (!user) throw new MarketAuthError("invalid_credentials", "Invalid username or password.");
    if (!(await this.verifyPassword(password, user.passwordHash))) {
      throw new MarketAuthError("invalid_credentials", "Invalid username or password.");
    }
    return user;
  }

  getUser(username: string): MarketUser | undefined {
    return this.users[username.trim().toLowerCase()];
  }

  // ------------------------------------------------------------- sessions

  createSession(username: string, ttlMs = 7 * 24 * 60 * 60 * 1000): string {
    const exp = Date.now() + ttlMs;
    const payload = `v1.${Buffer.from(username).toString("base64url")}.${exp}`;
    const sig = this.sign(payload);
    return `${payload}.${sig}`;
  }

  verifySession(token: string | undefined): MarketUser | undefined {
    if (!token) return undefined;
    const parts = token.split(".");
    if (parts.length !== 4 || parts[0] !== "v1") return undefined;
    const [, , expRaw, sig] = parts;
    const exp = Number(expRaw);
    if (!Number.isFinite(exp) || exp < Date.now()) return undefined;
    const payload = parts.slice(0, 3).join(".");
    if (sig === undefined || !timingSafeEqual(Buffer.from(sig), Buffer.from(this.sign(payload)))) return undefined;
    const username = Buffer.from(parts[1] ?? "", "base64url").toString("utf8");
    return this.users[username];
  }

  private sign(payload: string): string {
    return createHmac("sha256", this.secret).update(payload).digest("hex").slice(0, 32);
  }

  // ------------------------------------------------- one-time tokens

  /** Issue a signed one-time token (e.g. password reset, email verification). */
  createOneTimeToken(username: string, kind: "reset" | "verify", ttlMs = 60 * 60 * 1000): string {
    const normalized = username.trim().toLowerCase();
    if (!this.users[normalized]) throw new MarketAuthError("user_not_found", "User not found.");
    const exp = Date.now() + ttlMs;
    const payload = `${kind}.${Buffer.from(normalized).toString("base64url")}.${exp}`;
    return `${payload}.${this.sign(payload)}`;
  }

  /** Validate a one-time token and return the username, or null. */
  verifyOneTimeToken(token: string | undefined, kind: "reset" | "verify"): string | null {
    if (!token) return null;
    const parts = token.split(".");
    if (parts.length !== 4 || parts[0] !== kind) return null;
    const [, , expRaw, sig] = parts;
    const exp = Number(expRaw);
    if (!Number.isFinite(exp) || exp < Date.now()) return null;
    const payload = parts.slice(0, 3).join(".");
    if (sig === undefined || !timingSafeEqual(Buffer.from(sig), Buffer.from(this.sign(payload)))) return null;
    const username = Buffer.from(parts[1] ?? "", "base64url").toString("utf8");
    return this.users[username] ? username : null;
  }

  async setPassword(username: string, newPassword: string): Promise<void> {
    const normalized = username.trim().toLowerCase();
    const user = this.users[normalized];
    if (!user) throw new MarketAuthError("user_not_found", "User not found.");
    if (newPassword.length < 8) {
      throw new MarketAuthError("password_weak", "Password must be at least 8 characters.");
    }
    this.users = {
      ...this.users,
      [normalized]: { ...user, passwordHash: await this.hashPassword(newPassword) },
    };
    this.save();
  }

  async markEmailVerified(username: string): Promise<MarketUser> {
    const normalized = username.trim().toLowerCase();
    const user = this.users[normalized];
    if (!user) throw new MarketAuthError("user_not_found", "User not found.");
    const next: MarketUser = { ...user, emailVerified: true };
    this.users = { ...this.users, [normalized]: next };
    this.save();
    return next;
  }

  // ------------------------------------------------------------- key vault

  /** Encrypt a registry API key so the raw secret is not stored at rest. */
  encryptKey(secret: string): string {
    const key = this.vaultKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ct = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString("hex")}:${tag.toString("hex")}:${ct.toString("hex")}`;
  }

  decryptKey(encrypted: string): string {
    const [ivHex, tagHex, ctHex] = encrypted.split(":");
    if (!ivHex || !tagHex || !ctHex) throw new MarketAuthError("vault_broken", "Stored key is corrupt.");
    const decipher = createDecipheriv("aes-256-gcm", this.vaultKey(), Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return Buffer.concat([decipher.update(Buffer.from(ctHex, "hex")), decipher.final()]).toString("utf8");
  }

  private vaultKey(): Buffer {
    return createHmac("sha256", this.secret).update("mcsl-market-key-vault-v1").digest();
  }

  async linkPublisher(
    username: string,
    publisher: Omit<MarketUserPublisher, "createdAt"> & { createdAt?: string },
  ): Promise<MarketUser> {
    const user = this.getUser(username);
    if (!user) throw new MarketAuthError("user_not_found", "User not found.");
    if (user.publisher) {
      throw new MarketAuthError("publisher_linked", "A registry publisher is already linked to this account.");
    }
    const next: MarketUser = {
      ...user,
      publisher: {
        slug: publisher.slug,
        name: publisher.name,
        keyId: publisher.keyId,
        keyEncrypted: publisher.keyEncrypted,
        createdAt: publisher.createdAt ?? new Date().toISOString(),
      },
    };
    this.users = { ...this.users, [user.username]: next };
    this.save();
    return next;
  }

  async updatePublisherKey(username: string, keyId: string, keyEncrypted: string): Promise<MarketUser> {
    const user = this.getUser(username);
    if (!user?.publisher) throw new MarketAuthError("publisher_linked", "No linked publisher.");
    const next: MarketUser = {
      ...user,
      publisher: { ...user.publisher, keyId, keyEncrypted },
    };
    this.users = { ...this.users, [user.username]: next };
    this.save();
    return next;
  }

  async unlinkPublisher(username: string): Promise<MarketUser> {
    const user = this.getUser(username);
    if (!user) throw new MarketAuthError("user_not_found", "User not found.");
    const next: MarketUser = { ...user, publisher: undefined };
    this.users = { ...this.users, [user.username]: next };
    this.save();
    return next;
  }

  countUsers(): number {
    return Object.keys(this.users).length;
  }
}
