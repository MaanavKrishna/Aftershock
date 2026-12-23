/**
 * How to get the command line without an account or a package registry: one file from this site. Don't show an
 * `npx aftershock` command until the name is ours on npm. Whoever takes it first could run anything on the machine
 * of someone who follows these pages.
 */
const FILE = "https://aftershock-mk.vercel.app/aftershock.mjs";
export const GET_CLI = `curl -fsSL ${FILE} -o ~/aftershock.mjs`;
export const FIRST_DRILL = `${GET_CLI}
cd your-project
node ~/aftershock.mjs drill`;
