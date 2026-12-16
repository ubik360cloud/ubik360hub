// Makes the value for HUB_PASSWORD_HASH. Run: npm run hash-password
// The password is typed in the terminal and never stored; only its scrypt hash is printed.
import { randomBytes, scryptSync } from "node:crypto";
import { createInterface } from "node:readline";

const rl = createInterface({ input: process.stdin, output: process.stdout });
rl.question("Hub password (12+ characters): ", (pw) => {
  rl.close();
  if (pw.length < 12) {
    console.error("Use at least 12 characters.");
    process.exit(1);
  }
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, 32);
  console.log("\nHUB_PASSWORD_HASH=" + ["scrypt", salt.toString("base64"), hash.toString("base64")].join("$"));
});
