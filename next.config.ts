import type { NextConfig } from "next";

// Several dependencies (unpdf/PDF.js, Vitest 5) need Node 22.12+. Fail early with a
// clear message instead of a confusing runtime error deep inside a library.
const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  throw new Error(`Job Copilot needs Node 22.12+ (found ${process.versions.node}). Run \`nvm use\` in the project folder.`);
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Load unpdf from node_modules at runtime instead of bundling it; it lazy-loads its PDF.js build.
  serverExternalPackages: ["unpdf"],
  // /evals reads result files at request time; a deployment must ship them with the route.
  outputFileTracingIncludes: {
    "/evals": ["./evals/results/**/*", "./evals/score/dataset.jsonl"],
  },
  experimental: {
    serverActions: {
      // CV uploads go through a Server Action (default limit 1 MB). The app itself caps PDFs at 5 MB;
      // the extra room covers multipart overhead.
      bodySizeLimit: "6mb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
