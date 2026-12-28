// Fails the build if anything secret-looking reaches the published files.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// sb_secret_ alone isn't enough, because supabase-js contains the bare prefix.
const FORBIDDEN = [
  /sb_secret_[A-Za-z0-9_-]{10,}/,
  /"role"\s*:\s*"service_role"/,
  /sk-ant-[a-z0-9]{3,}-/,
  /ROUTINE_FIRE/,
  /USDA_API_KEY/,
];

// Supabase's older keys are JWTs, with the role written inside in base64.
const isServiceKey = (jwt) => /"role"\s*:\s*"service_role"/.test(Buffer.from(jwt.split(".")[1], "base64url").toString());

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.(js|html|json|webmanifest|map|css)$/.test(name)) yield path;
  }
}

const hits = [];
const folder = process.argv[2] ?? "dist";
for (const file of walk(folder)) {
  const text = readFileSync(file, "utf8");
  for (const pattern of FORBIDDEN) {
    if (pattern.test(text)) hits.push(`${file}: ${pattern}`);
  }
  if (text.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g)?.some(isServiceKey)) hits.push(`${file}: a service_role key`);
}

if (hits.length > 0) {
  console.error(`Secret-looking text in the bundle:\n${hits.join("\n")}`);
  process.exit(1);
}
console.log(`Bundle check passed: nothing secret-looking in ${folder}`);
