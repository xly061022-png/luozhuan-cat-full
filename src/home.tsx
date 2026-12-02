"use client";


import { preparePhoto } from "./prepare-cat-photo";
import { useEffect, useRef, useState, type FormEvent } from "react";

type Cat = { id: string; name: string; gender: string; personality: string; createdAt: string };
type Gallery = { items: Cat[]; more: boolean };

async function readGallery(before?: string): Promise<Gallery> {
  const response = await fetch(before ? "/api/cats?before=" + encodeURIComponent(before) : "/api/cats");
  if (!response.ok) throw new Error("档案加载失败，请重试。");
  return response.json();
}


export default function Home() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<Cat[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [galleryError, setGalleryError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [fileName, setFileName] = useState("");

  async function load(before?: string) {
    setLoading(true);
    setGalleryError("");
    try {
      const result = await readGallery(before);
      setItems(previous => before ? [...previous, ...result.items] : result.items);
      setMore(result.more);
    } catch (error) {
      setGalleryError(error instanceof Error ? error.message : "档案加载失败，请重试。");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  function openForm() {
    setFormError("");
    setNotice("");
    dialog.current?.showModal();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const photo = form.get("photo");
    if (!(photo instanceof File) || !photo.size) {
      setFormError("请先选择一张猫咪照片。");
      return;
    }

    setSaving(true);
    setFormError("");
    try {
      form.set("photo", await preparePhoto(photo), "cat.jpg");
      const response = await fetch("/api/cats", { method: "POST", body: form });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? "档案未能保存，请稍后重试。");
      const item = result as Cat;
      await load();
      setItems(previous => previous.some(cat => cat.id === item.id) ? previous : [item, ...previous]);
      formElement.reset();
      setFileName("");
      dialog.current?.close();
      setNotice("已为「" + item.name + "」建立档案。");
      document.getElementById("archive")?.scrollIntoView({ block: "start" });
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "档案未能保存，请稍后重试。");
    } finally {
      setSaving(false);
    }
  }

  return <>
    <header className="top"><div className="wrap nav">
      <a href="#" className="brand"><img src="/cat-archive-logo.jpg" alt="" width="40" height="40" /><strong>螺专猫咪档案</strong></a>
      <button className="button small" onClick={openForm}><span aria-hidden="true">＋</span> 添加档案</button>
    </div></header>
    <main className="wrap">
      <section className="hero">
        <div className="intro">
          <h1>给流浪猫<br />建一份<span>档案</span></h1>
          <p>上传一张照片，记下它的名字、性别和性格。<br className="desktop" />一起把身边遇见的小猫记录下来。</p>
          <button className="button" onClick={openForm}><span aria-hidden="true">＋</span> 为猫咪建档</button>
        </div>
        <div className="cover" role="img" aria-label="螺专猫咪守护海报，多只猫咪围绕标题"></div>
      </section>
      <section id="archive" className="archive" aria-labelledby="archive-title">
        <div className="section-head"><h2 id="archive-title">猫咪档案</h2>{items.length > 0 && <span>{items.length}{more ? "+" : ""} 份档案</span>}</div>
        <p className="notice" role="status">{notice}</p>
        {galleryError && <p role="alert">{galleryError} <button className="button secondary small" onClick={() => load()}>重新加载</button></p>}
        {loading && items.length === 0 && <p className="empty" role="status">正在加载档案…</p>}
        {!loading && !galleryError && items.length === 0 && <div className="empty">
          <img src="/cat-mark.svg" width="50" height="50" alt="" /><h3>还没有猫咪档案</h3>
          <button className="button secondary small" onClick={openForm}>添加第一份档案</button>
        </div>}
        <div className="grid">{items.map(cat => <a key={cat.id} className="card archive-card" href={"/cats/" + cat.id}>
          <img src={"/api/photo/" + cat.id} alt={cat.name + "的照片"} loading="lazy" />
          <div className="card-copy">
            <div className="card-title"><h3>{cat.name}</h3><span>{cat.gender}</span></div>
            <p>{cat.personality}</p>
          </div>
        </a>)}</div>
        {more && <div className="more"><button className="button secondary" disabled={loading} onClick={() => load(items.at(-1)?.id)}>{loading ? "正在加载…" : "加载更多"}</button></div>}
      </section>
    </main>
    <dialog ref={dialog} aria-labelledby="dialog-title" onCancel={event => { if (saving) event.preventDefault(); }}>
      <div className="dialog-head"><h2 id="dialog-title">添加猫咪档案</h2><button aria-label="关闭" className="close" disabled={saving} onClick={() => dialog.current?.close()}>×</button></div>
      <form onSubmit={submit}>
        <label className="upload">猫咪照片<input name="photo" type="file" accept="image/*" required onChange={event => setFileName(event.target.files?.[0]?.name ?? "")} /><span>{fileName || "选择照片 · 最大 20 MB"}</span></label>
        <div className="form-row">
          <label>名字<input name="name" placeholder="例如，小橘" required maxLength={30} /></label>
          <label>性别<select name="gender" defaultValue="" required><option value="" disabled>请选择</option><option>公猫</option><option>母猫</option><option>未知</option></select></label>
        </div>
        <label>性格<textarea name="personality" rows={3} placeholder="例如，有点胆小，熟悉后会主动靠近。" required maxLength={300} /></label>
        <p className="form-note">提交后，照片和档案会公开展示。</p>
        {formError && <p className="error" role="alert">{formError}</p>}
        <button type="submit" className="button wide" disabled={saving}>{saving ? "正在保存…" : "发布档案"}</button>
      </form>
    </dialog>
  </>;
}
