import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // Declare your Neon services here
  preview: {
    // Browsers may only open Realtime connections from these origins. Add the
    // deployed site with APP_ORIGIN (e.g. https://chess-online-xxxx.onrender.com)
    // when running `neon deploy`.
    realtime: {
      allowedOrigins: [
        "http://localhost:3000",
        ...(process.env.APP_ORIGIN ? [process.env.APP_ORIGIN] : []),
      ],
    },
  },
  auth: true,
  buckets: {
    // "private" is the default; use "public_read" for anonymous reads
    uploads: { access: "private" },
  },
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      // Default branch: no overrides, uses project defaults
      return {};
    }
    if (!branch.exists) {
      // New non-default branches: auto-expire
      // Run `neon checkout <name>` to create a new branch with these settings
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});
