import { createRoot } from "react-dom/client";
import Home from "./home";
import CatDetail from "./cat-detail";
import "./globals.css";
import "./details.css";

const cat = /^\/cats\/(\d{13}-[a-f0-9-]{36})\/?$/.exec(window.location.pathname);
createRoot(document.getElementById("root")!).render(cat ? <CatDetail id={cat[1]} /> : <Home />);
