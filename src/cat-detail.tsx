"use client";



import { useEffect, useRef, useState, type FormEvent } from "react";
import { preparePhoto } from "./prepare-cat-photo";

type Photo = { id: string; caption: string; createdAt: string; canDelete: boolean };
type Message = { id: string; message: string; createdAt: string; canDelete: boolean };
type Detail = {
  cat: { id: string; name: string; gender: string; personality: string; canDelete: boolean };
  updatedAt: string;
  photos: Photo[];
  more: boolean;
  messages: Message[];
};

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  dateStyle: "medium",
  timeStyle: "short",
});

function Timestamp({ value }: { value: string }) {
  return <time dateTime={value}>{dateFormat.format(new Date(value))}</time>;
}

async function readJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "操作失败，请稍后重试。");
  return data as T;
}

function refreshDetail(previous: Detail, latest: Detail): Detail {
  const oldest = latest.photos.at(-1);
  if (!latest.more || !oldest || !previous.photos.some(photo => photo.id === oldest.id)) return latest;

  const older = previous.photos.filter(photo => photo.id < oldest.id);
  return {
    ...latest,
    photos: [...latest.photos, ...older],
    more: older.length ? previous.more : latest.more,
  };
}

function Danmaku({ messages, enabled }: { messages: Message[]; enabled: boolean }) {
  const [active, setActive] = useState<{ id: string; text: string; key: number; lane: number }[]>([]);
  const queue = useRef(messages);
  useEffect(() => { queue.current = messages; }, [messages]);

  useEffect(() => {
    if (!enabled) return;
    let index = 0;
    const push = () => {
      const items = queue.current;
      if (!items.length) return;
      const key = index++;
      const item = items[key % items.length];
      setActive(previous => [...previous.slice(-3), { id: item.id, text: item.message, key, lane: key % 4 }]);
    };
    push();
    const timer = window.setInterval(push, 2500);
    return () => window.clearInterval(timer);
  }, [enabled]);

  return enabled && <div className="danmaku-overlay" aria-hidden="true">
    {active.filter(item => messages.some(message => message.id === item.id))
      .map(item => <span key={item.key} style={{ top: (12 + item.lane * 18) + "%" }}>{item.text}</span>)}
  </div>;
}

export default function CatDetail({ id }: { id: string }) {

  const endpoint = "/api/cats/" + encodeURIComponent(id);
  const [detail, setDetail] = useState<Detail>();
  const [loadError, setLoadError] = useState("");
  const [photoFeedback, setPhotoFeedback] = useState("");
  const [messageFeedback, setMessageFeedback] = useState("");
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [sending, setSending] = useState(false);
  const [paging, setPaging] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [view, setView] = useState<"archive" | "daily">("archive");
  const [deleting, setDeleting] = useState(false);
  const [deleteFeedback, setDeleteFeedback] = useState("");
  const detailRevision = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    readJson<Detail>(endpoint, { signal: controller.signal })
      .then(setDetail)
      .catch(error => { if (!controller.signal.aborted) setLoadError(error.message); });
    return () => controller.abort();
  }, [endpoint]);

  const loaded = Boolean(detail);
  useEffect(() => {
    if (!loaded || view !== "daily") return;
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (document.hidden || pending) return;
      pending = true;
      const revision = detailRevision.current;
      try {
        const result = await readJson<Detail>(endpoint, { signal: controller.signal });
        if (!controller.signal.aborted && revision === detailRevision.current)
          setDetail(previous => previous ? refreshDetail(previous, result) : result);
      } catch {
        // Keep the last successful view if the network is temporarily unavailable.
      } finally {
        pending = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [endpoint, loaded, view]);

  async function loadMore() {
    const before = detail?.photos.at(-1)?.id;
    if (!before || paging) return;
    setPaging(true);
    setPhotoFeedback("");
    try {
      const result = await readJson<Detail>(endpoint + "?before=" + encodeURIComponent(before));
      detailRevision.current++;
      setDetail(previous => previous && {
        ...previous,
        photos: [...new Map([...previous.photos, ...result.photos].map(item => [item.id, item])).values()],
        more: result.more,
      });
    } catch (error) {
      setPhotoFeedback(error instanceof Error ? error.message : "照片加载失败。");
    } finally {
      setPaging(false);
    }
  }

  async function submitPhoto(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingPhoto) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const file = form.get("photo");
    if (!(file instanceof File) || !file.size) return;
    setSavingPhoto(true);
    setPhotoFeedback("");
    try {
      form.set("photo", await preparePhoto(file), "daily.jpg");
      const photo = await readJson<Photo>(endpoint + "?kind=photo", { method: "POST", body: form });
      detailRevision.current++;
      setDetail(previous => previous && {
        ...previous,
        updatedAt: photo.createdAt > previous.updatedAt ? photo.createdAt : previous.updatedAt,
        photos: [photo, ...previous.photos.filter(item => item.id !== photo.id)],
      });
      formElement.reset();
      setPhotoFeedback("日常照片已发布。");
    } catch (error) {
      setPhotoFeedback(error instanceof Error ? error.message : "照片未能发布。");
    } finally {
      setSavingPhoto(false);
    }
  }

  async function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const element = event.currentTarget;
    setSending(true);
    setMessageFeedback("");
    try {
      const message = await readJson<Message>(endpoint + "?kind=danmaku", { method: "POST", body: new FormData(element) });
      detailRevision.current++;
      setDetail(previous => previous && {
        ...previous,
        messages: [message, ...previous.messages.filter(item => item.id !== message.id)].slice(0, 40),
      });
      element.reset();
      setMessageFeedback("弹幕已发送。");
    } catch (error) {
      setMessageFeedback(error instanceof Error ? error.message : "弹幕未能发送。");
    } finally {
      setSending(false);
    }
  }

  async function remove(kind: "cat" | "photo" | "danmaku", item?: string) {
    if (deleting || savingPhoto || sending || paging) return;
    const label = kind === "cat" ? "档案" : kind === "photo" ? "照片" : "弹幕";
    const prompt = kind === "cat"
      ? "删除这份档案？该猫咪的所有日常照片和弹幕也会一起删除。"
      : "删除这条" + label + "？";
    if (!window.confirm(prompt)) return;
    setDeleting(true);
    setDeleteFeedback("");
    try {
      const query = new URLSearchParams({ kind });
      if (item) query.set("item", item);
      await readJson(endpoint + "?" + query, { method: "DELETE" });
      detailRevision.current++;
      if (kind === "cat") {
        setDetail(undefined);
        window.location.assign("/#archive");
        return;
      }
      setDetail(previous => previous && {
        ...previous,
        photos: previous.photos.filter(photo => photo.id !== item),
        messages: previous.messages.filter(message => message.id !== item),
      });
      setDeleteFeedback(label + "已删除。");
      try {
        setDetail(await readJson<Detail>(endpoint));
      } catch {
        setDeleteFeedback(label + "已删除。刷新页面可查看最新记录。");
      }
    } catch (error) {
      setDeleteFeedback(error instanceof Error ? error.message : "删除失败。");
    } finally {
      setDeleting(false);
    }
  }

  const cannotDeleteNow = deleting || savingPhoto || sending || paging;

  return <>
    <header className="top"><div className="wrap nav">
      <a href="/" className="brand"><img src="/cat-archive-logo.jpg" alt="" width="40" height="40" /><strong>螺专猫咪档案</strong></a>
      <a className="button secondary small" href="/#archive">全部档案</a>
    </div></header>
    <main className="wrap detail">
      {!detail && <p role={loadError ? "alert" : "status"}>{loadError || "正在加载猫咪档案…"}</p>}
      {detail && <>
        <div className="detail-switch" role="group" aria-label="切换猫咪页面">
          <button type="button" aria-pressed={view === "archive"} aria-controls="cat-archive-view" onClick={() => setView("archive")}>档案</button>
          <button type="button" aria-pressed={view === "daily"} aria-controls="cat-daily-view" onClick={() => setView("daily")}>螺专猫咪日常</button>
        </div>
        <p className="notice" role="status">{deleteFeedback}</p>
        <section id="cat-archive-view" className="cat-profile" hidden={view !== "archive"}>
          <div className="profile-image">
            <img src={"/api/photo/" + detail.cat.id} alt={detail.cat.name + "的档案照片"} />
          </div>
          <div className="profile-copy">
            <div className="card-title"><h1>{detail.cat.name}</h1><span>{detail.cat.gender}</span></div>
            <p>{detail.cat.personality}</p>
            <p>最近更新 <Timestamp value={detail.updatedAt} /></p>
            {detail.cat.canDelete && <button className="button secondary small delete-button" disabled={cannotDeleteNow} onClick={() => remove("cat")}>删除档案</button>}
          </div>
        </section>
        <section id="cat-daily-view" hidden={view !== "daily"} aria-labelledby="cat-daily-title">
          <div className="daily-heading">
            <div><h1 id="cat-daily-title">螺专猫咪日常</h1><p>{detail.cat.name} · 最近更新 <Timestamp value={detail.updatedAt} /></p></div>
            <button type="button" className="button secondary small" aria-pressed={enabled} onClick={() => setEnabled(value => !value)}>{enabled ? "隐藏弹幕" : "显示弹幕"}</button>
          </div>
          <div className="profile-image daily-stage">
            <img src={"/api/photo/" + (detail.photos[0]?.id ?? detail.cat.id)} alt={detail.cat.name + (detail.photos.length ? "的最新日常照片" : "的档案照片")} />
            {view === "daily" && <Danmaku key={enabled ? "on" : "off"} messages={detail.messages} enabled={enabled} />}
          </div>
        <div className="detail-columns">
          <section aria-labelledby="daily-title">
            <div className="section-head"><h2 id="daily-title">日常照片</h2></div>
            <form className="detail-form" onSubmit={submitPhoto}>
              <label>猫咪照片<input name="photo" type="file" accept="image/*" required /></label>
              <label>日常说明（选填）<input name="caption" maxLength={200} /></label>
              <button className="button" disabled={savingPhoto || deleting || sending}>{savingPhoto ? "正在发布…" : "发布日常照片"}</button>
            </form>
            <p className="notice" role="status">{photoFeedback}</p>
            {detail.photos.length === 0 && <p className="empty">还没有日常照片。</p>}
            <div className="grid daily-grid">{detail.photos.map(photo => <article className="card" key={photo.id}>
              <img src={"/api/photo/" + photo.id} alt={photo.caption || detail.cat.name + "的日常照片"} loading="lazy" />
              <div className="card-copy"><Timestamp value={photo.createdAt} />{photo.caption && <p>{photo.caption}</p>}
                {photo.canDelete && <button className="delete-action" disabled={cannotDeleteNow} onClick={() => remove("photo", photo.id)}>删除照片</button>}
              </div>
            </article>)}</div>
            {detail.more && <div className="more"><button className="button secondary small" disabled={paging} onClick={loadMore}>{paging ? "正在加载…" : "查看更多照片"}</button></div>}
          </section>
          <section aria-labelledby="danmaku-title">
            <div className="section-head"><h2 id="danmaku-title">弹幕</h2></div>
            <form className="detail-form" onSubmit={submitMessage}>
              <label>给猫咪留句话<input name="message" maxLength={80} placeholder="最多 80 字" required /></label>
              <button className="button" disabled={sending || deleting || savingPhoto}>{sending ? "正在发送…" : "发送弹幕"}</button>
            </form>
            <p className="notice" role="status">{messageFeedback}</p>
            {detail.messages.length === 0 && <p className="empty">还没有弹幕。</p>}
            {detail.messages.length > 0 && <ul className="messages">{detail.messages.map(item => <li key={item.id}>
              <p>{item.message}</p><Timestamp value={item.createdAt} />
              {item.canDelete && <button className="delete-action" disabled={cannotDeleteNow} onClick={() => remove("danmaku", item.id)}>删除弹幕</button>}
            </li>)}</ul>}
          </section>
        </div>
        </section>
      </>}
    </main>
  </>;
}
