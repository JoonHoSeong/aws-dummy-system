import React, { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { api } from "../api";

const EXT_SUBS = [
  { id: "health", label: "Service Health & UIs" },
  { id: "opensearch", label: "OpenSearch" },
  { id: "kafka", label: "Kafka (MSK)" },
  { id: "trino", label: "Trino (Athena)" },
  { id: "bedrock", label: "Bedrock (LiteLLM)" },
  { id: "ecr", label: "ECR (Registry)" },
  { id: "mailpit", label: "SES Inbox (Mailpit)" },
];

export default function ExtendedCloudTab({ notify, initialSub }) {
  const [sub, setSub] = useState(initialSub || "health");
  useEffect(() => {
    if (initialSub) setSub(initialSub);
  }, [initialSub]);

  const [services, setServices] = useState([]);
  const [osSummary, setOsSummary] = useState({ health: {}, indices: [] });
  const [osDoc, setOsDoc] = useState({ index: "bio-docs", doc_id: "doc-1", body: '{"title":"Protein Folding"}' });
  const [osSearchRes, setOsSearchRes] = useState(null);

  const [topics, setTopics] = useState([]);
  const [newTopic, setNewTopic] = useState("bio-events");
  const [kafkaMsg, setKafkaMsg] = useState('{"event":"test"}');

  const [trinoSql, setTrinoSql] = useState("SELECT 1 AS ok, current_timestamp AS ts");
  const [trinoRes, setTrinoRes] = useState(null);

  const [models, setModels] = useState([]);
  const [prompt, setPrompt] = useState("Say hello in 5 words.");
  const [chatReply, setChatReply] = useState("");

  const [repos, setRepos] = useState([]);
  const [emails, setEmails] = useState([]);

  const loadSub = async () => {
    try {
      if (sub === "health") setServices((await api("/api/ext/services/health")).services || []);
      else if (sub === "opensearch") setOsSummary(await api("/api/ext/opensearch/summary"));
      else if (sub === "kafka") setTopics((await api("/api/ext/kafka/topics")).topics || []);
      else if (sub === "bedrock") setModels((await api("/api/ext/bedrock/models")).data || []);
      else if (sub === "ecr") setRepos((await api("/api/ext/ecr/repositories")).repositories || []);
      else if (sub === "mailpit") setEmails((await api("/api/ext/mailpit/messages")).messages || []);
    } catch (e) {
      notify(`Extended Service Error: ${e.message}`);
    }
  };

  useEffect(() => {
    loadSub();
  }, [sub]);

  const hostUrl = (port) => `${window.location.protocol}//${window.location.hostname}:${port}`;
  const inputCls = "px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-900 text-xs focus:outline-none focus:border-[#0972d3]";
  const cardCls = "p-4 rounded-lg bg-white border border-slate-300 shadow-sm space-y-3";
  const ctaCls = "px-3 py-1.5 rounded bg-[#ec7211] hover:bg-[#eb5f07] text-white text-xs font-bold";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 border-b border-slate-300 pb-2">
        {EXT_SUBS.map((t) => (
          <button
            key={t.id}
            onClick={() => setSub(t.id)}
            className={`px-3 py-1.5 rounded text-xs font-semibold transition ${
              sub === t.id ? "bg-[#0972d3] text-white" : "bg-white border border-slate-300 text-slate-700 hover:bg-slate-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {sub === "health" && (
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {services.map((s) => (
            <a key={s.name} href={hostUrl(s.port)} target="_blank" rel="noreferrer" className="p-4 rounded-lg bg-white border border-slate-300 shadow-sm hover:border-[#0972d3] transition block">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm text-[#0972d3]">{s.name}</span>
                <ExternalLink className="w-4 h-4 text-[#0972d3]" />
              </div>
              <div className="mt-2 flex items-center justify-between text-xs">
                <span className="font-mono text-slate-500">:{s.port}</span>
                <span className={s.healthy ? "text-emerald-700 font-semibold" : "text-rose-600 font-semibold"}>{s.healthy ? "Healthy" : "Down"}</span>
              </div>
            </a>
          ))}
        </div>
      )}

      {sub === "opensearch" && (
        <div className={cardCls}>
          <div className="text-xs text-slate-700">Cluster Status: <strong>{osSummary.health?.status || "-"}</strong> | Indices: {osSummary.indices?.length || 0}</div>
          <div className="flex flex-wrap gap-2">
            <input className={`w-32 ${inputCls}`} value={osDoc.index} onChange={(e) => setOsDoc({ ...osDoc, index: e.target.value })} />
            <input className={`w-28 ${inputCls}`} value={osDoc.doc_id} onChange={(e) => setOsDoc({ ...osDoc, doc_id: e.target.value })} />
            <input className={`flex-1 font-mono ${inputCls}`} value={osDoc.body} onChange={(e) => setOsDoc({ ...osDoc, body: e.target.value })} />
            <button onClick={async () => { await api("/api/ext/opensearch/index-doc", { method: "POST", body: JSON.stringify({ index: osDoc.index, doc_id: osDoc.doc_id, document: JSON.parse(osDoc.body) }) }); notify("Indexed doc"); loadSub(); }} className={ctaCls}>Index</button>
            <button onClick={async () => { setOsSearchRes(await api("/api/ext/opensearch/search", { method: "POST", body: JSON.stringify({ index: osDoc.index, query_text: "*" }) })); }} className="px-3 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold">Search *</button>
          </div>
          {osSearchRes && <pre className="p-3 rounded bg-[#0f172a] text-slate-100 text-xs max-h-52 overflow-auto">{JSON.stringify(osSearchRes.hits?.hits || osSearchRes, null, 2)}</pre>}
        </div>
      )}

      {sub === "kafka" && (
        <div className={cardCls}>
          <div className="flex flex-wrap gap-2">
            <input className={inputCls} value={newTopic} onChange={(e) => setNewTopic(e.target.value)} />
            <button onClick={async () => { await api("/api/ext/kafka/topics", { method: "POST", body: JSON.stringify({ topic: newTopic, partitions: 1 }) }); notify("Kafka topic created"); loadSub(); }} className="px-3 py-1.5 rounded border border-slate-300 bg-white text-xs font-semibold">Create Topic</button>
            <input className={`flex-1 font-mono ${inputCls}`} value={kafkaMsg} onChange={(e) => setKafkaMsg(e.target.value)} />
            <button onClick={async () => { await api("/api/ext/kafka/produce", { method: "POST", body: JSON.stringify({ topic: newTopic, message: kafkaMsg }) }); notify("Produced message"); }} className={ctaCls}>Produce</button>
          </div>
          <div className="text-xs font-mono text-slate-700">Topics: {topics.join(", ") || "(none)"}</div>
        </div>
      )}

      {sub === "trino" && (
        <div className={cardCls}>
          <div className="flex gap-2">
            <input className={`flex-1 font-mono ${inputCls}`} value={trinoSql} onChange={(e) => setTrinoSql(e.target.value)} />
            <button onClick={async () => { setTrinoRes(await api("/api/ext/trino/query", { method: "POST", body: JSON.stringify({ sql: trinoSql }) })); }} className={ctaCls}>Run Trino SQL</button>
          </div>
          {trinoRes && <pre className="p-3 rounded bg-[#0f172a] text-emerald-300 text-xs overflow-auto">{JSON.stringify(trinoRes, null, 2)}</pre>}
        </div>
      )}

      {sub === "bedrock" && (
        <div className={cardCls}>
          <div className="text-xs text-slate-600">Available Models: {models.map((m) => m.id).join(", ") || "bedrock/qwen4-local"}</div>
          <div className="flex gap-2">
            <input className={`flex-1 ${inputCls}`} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
            <button onClick={async () => { const r = await api("/api/ext/bedrock/chat", { method: "POST", body: JSON.stringify({ model: models[0]?.id || "bedrock/qwen4-local", prompt }) }); setChatReply(r.choices?.[0]?.message?.content || JSON.stringify(r)); }} className={ctaCls}>Invoke Model</button>
          </div>
          {chatReply && <div className="p-3 rounded bg-[#0f172a] text-sm text-emerald-300">{chatReply}</div>}
        </div>
      )}

      {sub === "ecr" && (
        <div className={cardCls}>
          <pre className="p-3 rounded bg-[#0f172a] text-slate-100 text-xs">{JSON.stringify(repos, null, 2)}</pre>
        </div>
      )}

      {sub === "mailpit" && (
        <div className={cardCls}>
          {emails.length === 0 ? <div className="text-xs text-slate-500">No captured emails in Mailpit.</div> : emails.map((m) => (
            <div key={m.ID} className="p-2 rounded bg-slate-50 border border-slate-200 flex justify-between text-xs">
              <span><strong>{m.Subject}</strong> — From: {m.From?.Address}</span>
              <span className="text-slate-500">{m.Created}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
