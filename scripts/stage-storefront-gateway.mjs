import { readFile, mkdir, readdir, copyFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../",import.meta.url));
const raw = process.argv[2];
if (!raw || !isAbsolute(raw)) throw new Error("Supply absolute path to a new gateway staging folder");
const dest = resolve(raw);
if (dest === resolve(source) || dest.startsWith(resolve(source)+"/")) throw new Error("Stage outside the OS checkout");
await mkdir(dest);
if ((await readdir(dest)).length) throw new Error("Stage must be empty");
const files = [
  "package-lock.json","prisma.config.ts","prisma/schema.prisma","tsconfig.json",
  "src/server/db.ts","src/server/errors.ts","src/server/services/storefront-rate-limit.ts",
  "src/server/services/storefront-account.ts","src/server/services/storefront-checkout.ts",
  "src/server/services/storefront-ingress.ts","src/server/services/storefront-mailer.ts",
  "src/server/services/storefront-collection-hold.ts",
  "src/app/api/storefront-account/[action]/route.ts",
];
for (const p of files) {
  await mkdir(dirname(join(dest,p)),{recursive:true});
  await copyFile(join(source,p),join(dest,p));
}
const pkg=JSON.parse(await readFile(join(source,"package.json"),"utf8"));
pkg.scripts={build:"next build --webpack",start:"next start",postinstall:"prisma generate"};
await writeFile(join(dest,"package.json"),JSON.stringify(pkg,null,2)+"\n");
await writeFile(join(dest,"next.config.mjs"),'export default {poweredByHeader:false,serverExternalPackages:["nodemailer","pg"]};\n');
await writeFile(join(dest,".gitignore"),".env*\n.vercel\n.next\nnode_modules\n");
console.log("Gateway-only staged: no staff pages, no migration/seed scripts and no secrets.");
