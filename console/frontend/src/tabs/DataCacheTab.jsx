import React, { useEffect, useState } from "react";
import { api } from "../api";

export default function DataCacheTab({ notify }) {
  const [dbSummary, setDbSummary] = useState({ extensions: [], graphs: [], tables: [] });
  const [queryText, setQueryText] = useState("SELECT extname, extversion FROM pg_extension ORDER BY extname;");
  const [isCypher, setIsCypher] = useState(false);
  const [queryResult, setQueryResult] = useState(null);

  const [redisInfo, setRedisInfo] = useState({ used_memory_human: "-", connected_clients: 0, dbsize: 0, keys: [] });
  const [redisForm, setRedisForm] = useState({ key: "bio:sample", value: "hello-valkey", ttl_seconds: "" });
  const [pubForm, setPubForm] = useState({ channel: "bio:events", message: '{"ping":1}' });

  const loadAll = async () => {
    try {
      const [db, r] = await Promise.all([api("/api/db/summary"), api("/api/redis/info")]);
      setDbSummary(db);
      setRedisInfo(r);
    } catch (e) {
      notify(`DB/Cache Error: ${e.message}`);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const runQuery = async () => {
    try {
      const res = await api("/api/db/query", {
        method: "POST",
        body: JSON.stringify({ query: queryText, is_cypher: isCypher }),
      });
      setQueryResult(res);
    } catch (e) {
      notify(`Query Error: ${e.message}`);
    }
  };

  const inputCls = "px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-900 text-xs font-mono focus:outline-none focus:border-[#0972d3]";
  const ctaCls = "px-3 py-1.5 rounded bg-[#ec7211] hover:bg-[#eb5f07] text-white text-xs font-bold";

  return (
    <div className="space-y-6">
      <div className="p-4 rounded-lg bg-white border border-slate-300 shadow-sm space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div>
            <h3 className="font-bold text-base text-slate-900">Amazon RDS / Neptune — PostgreSQL 16 + Apache AGE + pgvector (:5433)</h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Graphs: {dbSummary.graphs.map((g) => g.name).join(", ") || "-"} | Tables: {dbSummary.tables.length}
            </p>
          </div>
          <button
            onClick={async () => {
              const r = await api("/api/db/backup", { method: "POST" });
              notify(`Backup completed: ${r.output.slice(0, 60)}`);
            }}
            className={ctaCls}
          >
            Create DB Snapshot (Backup)
          </button>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          {dbSummary.tables.map((t) => (
            <span key={t.table_name} className="px-2 py-1 rounded bg-slate-50 border border-slate-200 font-mono text-slate-700">
              {t.table_name} ({t.est_rows})
            </span>
          ))}
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-3 text-xs text-slate-700">
            <label className="flex items-center gap-1.5 font-medium">
              <input type="checkbox" checked={isCypher} onChange={(e) => {
                setIsCypher(e.target.checked);
                if (e.target.checked) setQueryText("SELECT * FROM cypher('bio_graph', $$ MATCH (n) RETURN n LIMIT 10 $$) AS (v agtype);");
                else setQueryText("SELECT extname, extversion FROM pg_extension ORDER BY extname;");
              }} />
              Apache AGE Cypher Mode
            </label>
            <button onClick={runQuery} className={ctaCls}>Execute Query</button>
          </div>
          <textarea className="w-full px-3 py-2 rounded bg-[#0f172a] text-slate-100 border border-slate-700 text-xs font-mono" rows={3} value={queryText} onChange={(e) => setQueryText(e.target.value)} />
          {queryResult && (
            <pre className="p-3 rounded bg-[#0f172a] text-emerald-300 text-xs overflow-x-auto max-h-52">{JSON.stringify(queryResult.rows, null, 2)}</pre>
          )}
        </div>
      </div>

      <div className="p-4 rounded-lg bg-white border border-slate-300 shadow-sm space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <h3 className="font-bold text-base text-slate-900">Amazon ElastiCache — Valkey / Redis (:6379)</h3>
          <div className="text-xs text-slate-600">
            Memory: <strong className="text-slate-900">{redisInfo.used_memory_human}</strong> | Clients: <strong className="text-slate-900">{redisInfo.connected_clients}</strong> | Keys: <strong className="text-slate-900">{redisInfo.dbsize}</strong>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <input className={inputCls} placeholder="key" value={redisForm.key} onChange={(e) => setRedisForm({ ...redisForm, key: e.target.value })} />
          <input className={`flex-1 ${inputCls}`} placeholder="value" value={redisForm.value} onChange={(e) => setRedisForm({ ...redisForm, value: e.target.value })} />
          <button
            onClick={async () => {
              await api("/api/redis/set", {
                method: "POST",
                body: JSON.stringify({ key: redisForm.key, value: redisForm.value, ttl_seconds: redisForm.ttl_seconds ? Number(redisForm.ttl_seconds) : null }),
              });
              notify("Redis key saved");
              loadAll();
            }}
            className={ctaCls}
          >
            Set Key
          </button>
        </div>

        <div className="flex gap-2">
          <input className={inputCls} value={pubForm.channel} onChange={(e) => setPubForm({ ...pubForm, channel: e.target.value })} />
          <input className={`flex-1 ${inputCls}`} value={pubForm.message} onChange={(e) => setPubForm({ ...pubForm, message: e.target.value })} />
          <button
            onClick={async () => {
              const r = await api("/api/redis/publish", { method: "POST", body: JSON.stringify(pubForm) });
              notify(`Published to ${r.receivers} subscriber(s)`);
            }}
            className="px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
          >
            Pub/Sub Publish
          </button>
        </div>

        <div className="divide-y divide-slate-200 text-xs max-h-48 overflow-y-auto">
          {redisInfo.keys.map((k) => (
            <div key={k.key} className="py-1.5 flex justify-between items-center">
              <span className="font-mono text-slate-800">{k.key} = {k.value}</span>
              <button onClick={async () => { await api(`/api/redis/key?key=${encodeURIComponent(k.key)}`, { method: "DELETE" }); loadAll(); }} className="text-rose-600 hover:underline font-medium">Delete</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
