import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { migrateStorageKeys } from "./lib/storage";

// Copy any Caveat/Turtle-era localStorage keys into the Nautilus namespace
// before the first component reads them.
migrateStorageKeys();

createRoot(document.getElementById("root")!).render(<App />);
