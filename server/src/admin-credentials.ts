import { randomBytes } from "node:crypto";

import { generateTotpSecret, hashAdminPassword } from "./admin-auth.js";

const password = randomBytes(18).toString("base64url");
const totpSecret = generateTotpSecret();
const passwordHash = hashAdminPassword(password);
const issuer = "eTAS Uploader";
const account = "admin";
const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
const otpauth = `otpauth://totp/${label}?secret=${totpSecret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

console.log("아래 값은 지금 한 번만 표시됩니다. 안전한 암호 관리자에 보관하세요.\n");
console.log(`관리자 비밀번호: ${password}`);
console.log(`TOTP 수동 입력 키: ${totpSecret}`);
console.log(`TOTP 등록 URI: ${otpauth}\n`);
console.log("server/.env에 추가할 값:");
console.log(`ETAS_ADMIN_PASSWORD_HASH=${passwordHash}`);
console.log(`ETAS_ADMIN_TOTP_SECRET=${totpSecret}`);
