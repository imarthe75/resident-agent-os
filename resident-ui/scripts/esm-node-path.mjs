import { createRequire, registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const extraDirs = (process.env.NODE_PATH || "")
  .split(path.delimiter)
  .map((entry) => entry.trim())
  .filter(Boolean);

if (extraDirs.length > 0 && typeof registerHooks === "function") {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (initialError) {
        if (
          specifier.startsWith(".") ||
          specifier.startsWith("/") ||
          specifier.startsWith("node:") ||
          specifier.startsWith("file:")
        ) {
          throw initialError;
        }
        for (const dir of extraDirs) {
          try {
            return nextResolve(specifier, {
              ...context,
              parentURL: pathToFileURL(path.join(dir, "_esm_resolver.mjs")).href,
            });
          } catch {
            try {
              const req = createRequire(path.join(dir, "_cjs_resolver.cjs"));
              const resolved = req.resolve(specifier);
              return { url: pathToFileURL(resolved).href, shortCircuit: true };
            } catch {
              // continue to next NODE_PATH directory
            }
          }
        }
        throw initialError;
      }
    },
  });
}
