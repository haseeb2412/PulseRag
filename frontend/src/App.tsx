import { useEffect, useState } from "react";
import "./App.css";
import { API_BASE } from "./config";
import { AboutPage, ExplanationPage, FlowChartPage, WorkspacePage } from "./pages";

type PageId = "workspace" | "flow" | "about" | "explanation";

const NAV_ITEMS: { id: PageId; label: string; hint: string; icon: string }[] = [
  { id: "workspace", label: "Workspace", hint: "Upload and ask", icon: "01" },
  { id: "flow", label: "Flow chart", hint: "See the journey", icon: "02" },
  { id: "about", label: "About project", hint: "Why PulseRAG exists", icon: "03" },
  { id: "explanation", label: "Explanation", hint: "Learn the building blocks", icon: "04" },
];

const PAGE_META: Record<PageId, { eyebrow: string; title: string; description: string }> = {
  workspace: {
    eyebrow: "DOCUMENT INTELLIGENCE WORKSPACE",
    title: "PulseRAG Studio",
    description: "Follow every step from file to answer.",
  },
  flow: {
    eyebrow: "FROM FILE TO ANSWER",
    title: "How the system flows",
    description: "A simple map of the frontend, backend, and services working together.",
  },
  about: {
    eyebrow: "THE IDEA BEHIND PULSERAG",
    title: "Useful answers from your own documents",
    description: "What it does, why it helps, and the simple logic behind it.",
  },
  explanation: {
    eyebrow: "THE BUILDING BLOCKS",
    title: "A friendly guide to the architecture",
    description: "Learn what each technology does and why this project uses it.",
  },
};

export function App() {
  const [activePage, setActivePage] = useState<PageId>("workspace");
  const [apiStatus, setApiStatus] = useState<"checking" | "online" | "offline">("checking");
  const [documentCount, setDocumentCount] = useState(0);

  useEffect(() => {
    async function checkHealth() {
      try {
        const response = await fetch(`${API_BASE}/health`);
        setApiStatus(response.ok ? "online" : "offline");
      } catch {
        setApiStatus("offline");
      }
    }

    void checkHealth();
    const interval = window.setInterval(() => void checkHealth(), 1500);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">P</div>
          <div><strong>PulseRAG</strong><small>DOCUMENT STUDIO</small></div>
        </div>
        <p className="sidebar-label">YOUR SPACE</p>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => (
            <button
              className={`nav-item${activePage === item.id ? " nav-item--active" : ""}`}
              key={item.id}
              type="button"
              aria-current={activePage === item.id ? "page" : undefined}
              onClick={() => setActivePage(item.id)}
            >
              <span className="nav-icon">{item.icon}</span>
              <span className="nav-copy"><strong>{item.label}</strong><small>{item.hint}</small></span>
              {activePage === item.id && <span className="nav-active-dot" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className={`sidebar-connection sidebar-connection--${apiStatus}`}>
            <span className="status-light" />
            <div>
              <strong>{apiStatus === "online" ? "API connected" : apiStatus === "checking" ? "Checking API" : "API offline"}</strong>
              <small>{documentCount} documents in library</small>
            </div>
          </div>
          <p className="sidebar-version">LOCAL DEVELOPMENT <span>|</span> v0.1</p>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="page-heading">
            <p className="eyebrow">{PAGE_META[activePage].eyebrow}</p>
            <h1>{PAGE_META[activePage].title}</h1>
            <p className="brand-caption">{PAGE_META[activePage].description}</p>
          </div>
          <div className={`api-status api-status--${apiStatus}`} role="status">
            <span className="status-light" />
            API {apiStatus === "checking" ? "checking" : apiStatus}
          </div>
        </header>

        <main className="page-container">
          <div hidden={activePage !== "workspace"}>
            <WorkspacePage onDocumentCountChange={setDocumentCount} />
          </div>
          {activePage === "flow" && <FlowChartPage />}
          {activePage === "about" && <AboutPage />}
          {activePage === "explanation" && <ExplanationPage />}
        </main>

        <footer className="workspace-footer">
          <span>PulseRAG <b>|</b> documents become searchable knowledge</span>
          <span>Connected to <code>{API_BASE}</code></span>
        </footer>
      </div>
    </div>
  );
}

export default App;
