import "./zod-config.ts";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LOCALE } from "../shared/messages.ts";
import { App } from "./app.tsx";
import "./styles.css";

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element.");
document.documentElement.lang = LOCALE;
createRoot(root).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
