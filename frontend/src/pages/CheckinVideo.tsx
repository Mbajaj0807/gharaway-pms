import { useRef, useState } from "react";
import { api, upload, useApi } from "../api";
import { ago } from "../format";
import { Loading, useToast } from "../ui";

/** The check-in video sent together with the door code. */
export default function CheckinVideo() {
  const { data, error, setData } = useApi("/checkin-video");
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setProblem(null);
    try {
      setData(await work());
      toast(done);
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const choose = (file?: File) => {
    if (!file) return;
    if (file.size > data.maxBytes) return setProblem(`This video is ${(file.size / 1048576).toFixed(0)} MB. WhatsApp's limit is 16 MB.`);
    void run(() => upload(`/checkin-video?name=${encodeURIComponent(file.name)}`, file), "Check-in video saved");
  };

  const v = data?.video;
  return (
    <section className="card" aria-labelledby="vid">
      <div className="card-head">
        <h2 id="vid">Check-in video</h2>
        <span className="hint">sent with the door codes</span>
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <div className="video-body">
          {v?.url && <video src={v.url} controls preload="metadata" />}
          <div className="video-side">
            {v ? (
              <div className="muted">{v.name} · {(v.size / 1048576).toFixed(1)} MB · added {ago(v.uploadedAt)}</div>
            ) : (
              <div className="muted">No video yet. Until you add one, guests get the door codes as text only.</div>
            )}
            {!data.ready && <div className="notice warn">Storage isn't set up. Add S3_BUCKET and AWS_REGION to backend/.env.</div>}
            <div className="row">
              <button className="btn primary" disabled={busy || !data.ready} onClick={() => input.current?.click()}>{busy ? "Working…" : v ? "Replace video" : "Upload video"}</button>
              {v && <button className="btn" disabled={busy} onClick={() => window.confirm("Delete the check-in video? Guests will get the door codes as text only.") && run(() => api("/checkin-video", { method: "DELETE" }), "Check-in video deleted")}>Delete</button>}
              <input
                ref={input}
                type="file"
                accept="video/mp4"
                hidden
                onChange={(e) => {
                  choose(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </div>
            {problem && <div className="error" role="alert">{problem}</div>}
            <div className="footnote">MP4, up to 16 MB. Too big, or recorded on an iPhone? Send the video to yourself on WhatsApp, then save that copy and upload it here. Don't show a door code in the video: every guest gets the same one.</div>
          </div>
        </div>
      )}
    </section>
  );
}
