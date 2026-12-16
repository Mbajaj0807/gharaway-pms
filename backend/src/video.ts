import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "./config.js";
import { getSetting, setSetting } from "./db.js";

/** WhatsApp's limit for a video. */
export const MAX_VIDEO_BYTES = 16 * 1024 * 1024;
/** Meta downloads the video right after we send; an hour covers slow retries. */
const LINK_SECONDS = 3600;

export interface CheckinVideo { key: string; name: string; size: number; uploadedAt: string }

export class VideoError extends Error {}

// On EC2 the keys come from the instance's IAM role; nothing is stored in .env.
let client: S3Client | null = null;
const s3 = () => (client ??= new S3Client({ region: config.s3.region, ...(config.s3.endpoint ? { endpoint: config.s3.endpoint, forcePathStyle: true } : {}) }));

export const videoStorageReady = () => Boolean(config.s3.bucket);
export const checkinVideo = () => getSetting<CheckinVideo | null>("checkin_video", null);

/** Short-lived private link to the video, or null when there is none. */
export async function checkinVideoLink(): Promise<string | null> {
  const v = checkinVideo();
  if (!v) return null;
  if (!videoStorageReady()) throw new VideoError("S3_BUCKET is not set");
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: config.s3.bucket, Key: v.key }), { expiresIn: LINK_SECONDS });
}

export async function checkinVideoView() {
  const v = checkinVideo();
  let url: string | null = null;
  let error: string | null = null;
  try {
    url = await checkinVideoLink();
  } catch (err) {
    error = (err as Error).message;
  }
  return { ready: videoStorageReady(), maxBytes: MAX_VIDEO_BYTES, video: v && { name: v.name, size: v.size, uploadedAt: v.uploadedAt, url }, error };
}

/** WhatsApp only plays H.264 in an MP4. iPhones record HEVC by default, which it refuses. */
function checkVideo(data: Buffer): void {
  if (!data.length) throw new VideoError("The file is empty");
  if (data.length > MAX_VIDEO_BYTES) throw new VideoError("The video is over 16 MB, WhatsApp's limit");
  if (data.subarray(4, 8).toString("latin1") !== "ftyp") throw new VideoError("This isn't an MP4 video");
  if (data.subarray(8, 12).toString("latin1") === "qt  ") throw new VideoError("This is a MOV video. WhatsApp needs an MP4");
  if (!data.includes("avc1")) throw new VideoError("WhatsApp can't play this video format. It needs an MP4 with H.264");
}

export async function saveCheckinVideo(data: Buffer, name: string): Promise<void> {
  if (!videoStorageReady()) throw new VideoError("Set S3_BUCKET and AWS_REGION in backend/.env first");
  checkVideo(data);
  const old = checkinVideo();
  const key = `checkin/${randomUUID()}.mp4`;
  await s3().send(new PutObjectCommand({ Bucket: config.s3.bucket, Key: key, Body: data, ContentType: "video/mp4" }));
  setSetting("checkin_video", { key, name: name.slice(0, 120) || "video.mp4", size: data.length, uploadedAt: new Date().toISOString() });
  if (old) await removeObject(old.key);
}

export async function removeCheckinVideo(): Promise<void> {
  const v = checkinVideo();
  setSetting("checkin_video", null);
  if (v) await removeObject(v.key);
}

async function removeObject(key: string): Promise<void> {
  try {
    await s3().send(new DeleteObjectCommand({ Bucket: config.s3.bucket, Key: key }));
  } catch (err) {
    console.error(`[video] old file ${key} was not deleted: ${(err as Error).message}`);
  }
}
