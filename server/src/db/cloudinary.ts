// src/db/cloudinary.ts
//
// Cloudinary stores profile pictures and banners. The SDK is configured once here;
// features import `cloudinary` from this file. While the three keys are empty
// (local development) CLOUDINARY_ENABLED is false and upload endpoints answer 503.
import { v2 as cloudinary } from "cloudinary";
import https from "node:https";
import { inspect } from "node:util";
import {
  CLOUDINARY_CLOUD_NAME,
  CLOUDINARY_API_KEY,
  CLOUDINARY_API_SECRET,
  CLOUDINARY_ENABLED,
  CLOUDINARY_FOLDER,
} from "../config/env.ts";

if (CLOUDINARY_ENABLED) {
  try {
    cloudinary.config({
      cloud_name: CLOUDINARY_CLOUD_NAME,
      api_key: CLOUDINARY_API_KEY,
      api_secret: CLOUDINARY_API_SECRET,
      secure: true,
    });
  } catch (err) {
    process.stderr.write(
      `[CLOUDINARY] Configuring the SDK for cloud=${CLOUDINARY_CLOUD_NAME} failed: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
}

// Called once at boot. A wrong key fails here, at deploy time, instead of on the
// first user's upload.
// Every Cloudinary call goes through this agent (passed as `agent` in each call).
// Why: Node's default HTTPS agent gives a connection only 5 seconds to OPEN; the
// SDK's own 60-second timeout starts only after that. A short network slowdown while
// connecting then failed uploads at exactly 5 s ("Request Timeout", http_code 499).
// Here opening gets 20 s; after that the SDK's 60 s applies. keepAlive reuses
// connections between calls, so most calls don't open a new one at all.
export const cloudinaryAgent = new https.Agent({
  keepAlive: true,
  timeout: 20000,
});

// Options of every delete (destroy): remove the image and clear it from the CDN cache.
export const CLOUDINARY_DESTROY_OPTIONS = {
  resource_type: "image" as const,
  invalidate: true,
  agent: cloudinaryAgent,
};

export const verifyCloudinary = async (): Promise<void> => {
  if (!CLOUDINARY_ENABLED) {
    process.stdout.write(
      "[BOOT] Cloudinary is off (CLOUDINARY_* empty): image uploads will answer 503.\n",
    );
    return;
  }

  try {
    await cloudinary.api.ping({ agent: cloudinaryAgent });
    process.stdout.write(
      `[BOOT] Cloudinary reachable (cloud=${CLOUDINARY_CLOUD_NAME}, folder=${CLOUDINARY_FOLDER}).\n`,
    );
  } catch (err) {
    process.stderr.write(
      `[CLOUDINARY] Startup ping failed for cloud=${CLOUDINARY_CLOUD_NAME}: ${inspect(err, { depth: null })}\n`,
    );
    throw err;
  }
};

export { cloudinary };
