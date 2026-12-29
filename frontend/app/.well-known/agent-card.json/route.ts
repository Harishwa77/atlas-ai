import { NextRequest, NextResponse } from "next/server";
import { publicOrigin } from "@/lib/atlas/service";
import { ATLAS_VERSION } from "@/lib/atlas/store";

export function GET(req: NextRequest) {
  const base = publicOrigin(req);
  return NextResponse.json({
    name: "ATLAS Research-to-Paper Agent",
    description:
      "Evidence-backed comparison of research papers and code projects, literature checks, and paper drafting.",
    url: base,
    version: ATLAS_VERSION,
    protocolVersion: "0.3.0",
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: true },
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["application/json", "text/markdown", "application/x-bibtex"],
    skills: [
      {
        id: "analyze_project",
        name: "Analyze Papers vs Project",
        description: "Build evidence-backed alignment, gaps, novelty candidates, roadmap, and draft.",
        tags: ["research", "comparison", "evidence"],
      },
      {
        id: "literature_check",
        name: "Broad Literature Check",
        description: "Search OpenAlex/Crossref/arXiv and score lexical overlap.",
        tags: ["literature", "novelty"],
      },
      {
        id: "evidence_inspect",
        name: "Evidence Inspector",
        description: "Return page- and code-locator citations for a project.",
        tags: ["evidence", "citations"],
      },
      {
        id: "draft_paper",
        name: "Generate Paper Draft",
        description: "Generate Markdown/LaTeX/BibTeX/DOCX/ZIP research draft packages.",
        tags: ["paper", "publishing"],
      },
      {
        id: "research_chat",
        name: "Gemini Research Chatbot",
        description: "Evidence-grounded conversational Q&A over papers, repo, gaps, innovations, and publishing steps.",
        tags: ["chat", "gemini", "evidence"],
      },
    ],
    extensions: {
      agentic_web: { manifest: "/agent-manifest.json", invoke: "/api/v1/agent/invoke" },
    },
  });
}
