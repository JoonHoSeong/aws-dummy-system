import React, { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import {
  Activity,
  Box,
  Cpu,
  Database,
  ExternalLink,
  HardDrive,
  KeyRound,
  LogOut,
  Play,
  RefreshCw,
  Server,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { api, setCsrfToken } from "./api";

const TABS = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "ec2", label: "EC2 Instances", icon: Server },
  { id: "batch", label: "GPU Batch", icon: Cpu },
  { id: "aws", label: "S3 & AWS Resources", icon: Database },
  { id: "links", label: "Quick Links", icon: ExternalLink },
  { id: "audit", label: "Audit Logs", icon: ShieldCheck },
];

const QUICK_LINKS = [
  { name: "MinIO Console (S3)", port: 9001, desc: "S3 버킷 및 오브젝트 관리" },
  { name: "Grafana", port: 3000, desc: "통합 메트릭·로그·트레이싱 대시보드" },
  { name: "Prometheus", port: 9090, desc: "PromQL 메트릭 탐색기" },
  { name: "Keycloak (Cognito)", port: 8180, desc: "OIDC / OAuth2 인증 관리" },
  { name: "Apache Airflow (MWAA)", port: 8082, desc: "DAG 워크플로우 오케스트레이션" },
  { name: "Mailpit (SES UI)", port: 8025, desc: "로컬 발송 이메일 확인" },
  { name: "Trino (Athena)", port: 8080, desc: "분산 SQL 쿼리 UI" },
  { name: "Traefik Dashboard", port: 8888, desc: "ALB / 리버스 프록시 라우팅 현황" },
];

function StatusBadge({ status }) {
  const s = (status || "").toLowerCase();
  const cls =
    s === "running" || s === "succeeded" || s === "healthy" || s === "success"
      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
      : s === "runnable" || s === "starting"
      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
      : "bg-rose-500/15 text-rose-300 border-rose-500/30";
  return <span className={`px-2 py-0.5 text-xs font-medium rounded border ${cls}`}>{status}</span>;
}

function Modal({ title, onClose, children, wide = false }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className={`bg-slate-900 border border-slate-700 rounded-xl shadow-2xl w-full ${wide ? "max-w-4xl" : "max-w-lg"} max-h-[88vh] flex flex-col`}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <h3 className="font-semibold text-slate-100">{title}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-4 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

function WebTerminalModal({ instanceId, onClose }) {
  const termRef = useRef(null);

  useEffect(() => {
    const term = new XTerm({
      cursorBlink: true,
      theme: { background: "#020617", foreground: "#e2e8f0" },
      fontSize: 13,
      rows: 22,
    });
    term.open(termRef.current);

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/ec2/${instanceId}/terminal`);

    ws.onopen = () => term.writeln(`\x1b[32mConnected to ${instanceId}\x1b[0m`);
    ws.onmessage = (e) => term.write(e.data);
    ws.onclose = () => term.writeln("\r\n\x1b[33m[Session closed]\x1b[0m");
    term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    });

    return () => {
      ws.close();
      term.dispose();
    };
  }, [instanceId]);

  return (
    <Modal title={`Web Terminal — ${instanceId}`} onClose={onClose} wide>
      <div ref={termRef} className="rounded-lg overflow-hidden border border-slate-800 p-1 bg-slate-950" />
    </Modal>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [loginForm, setLoginForm] = useState({ username: "admin", password: "", totp_code: "" });
  const [loginError, setLoginError] = useState("");
  const [tab, setTab] = useState("overview");
  const [toast, setToast] = useState("");

  const [overview, setOverview] = useState({ host: {}, gpus: [], containers: [] });
  const [ec2Instances, setEc2Instances] = useState([]);
  const [ec2Types, setEc2Types] = useState({});
  const [batchJobs, setBatchJobs] = useState([]);
  const [batchDefs, setBatchDefs] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);

  const [logModal, setLogModal] = useState(null);
  const [termInstance, setTermInstance] = useState(null);
  const [showEc2Modal, setShowEc2Modal] = useState(false);
  const [ec2Form, setEc2Form] = useState({ name: "", instance_type: "t3.micro", user_data: "" });
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchForm, setBatchForm] = useState({
    job_name: "gpu-job",
    image: "nvidia/cuda:12.8.1-base-ubuntu24.04",
    command: "nvidia-smi -L",
    gpus: 1,
    required_vram_mb: 2048,
    priority: 0,
  });

  // AWS Resources tab state
  const [awsSubTab, setAwsSubTab] = useState("s3");
  const [buckets, setBuckets] = useState([]);
  const [selectedBucket, setSelectedBucket] = useState("");
  const [s3Objects, setS3Objects] = useState([]);
  const [s3Upload, setS3Upload] = useState({ key: "test.txt", content: "hello from console" });
  const [queues, setQueues] = useState([]);
  const [selectedQueue, setSelectedQueue] = useState("");
  const [sqsMsg, setSqsMsg] = useState('{"hello":"sqs"}');
  const [sqsReceived, setSqsReceived] = useState([]);
  const [ssmParams, setSsmParams] = useState([]);
  const [ssmForm, setSsmForm] = useState({ name: "/bio/console/sample", value: "ok" });
  const [secrets, setSecrets] = useState([]);
  const [secretForm, setSecretForm] = useState({ name: "bio/console/secret", secret_string: '{"key":"val"}' });
  const [dynamoTables, setDynamoTables] = useState([]);
  const [selectedTable, setSelectedTable] = useState("");
  const [dynamoItems, setDynamoItems] = useState([]);
  const [dynamoItemJson, setDynamoItemJson] = useState('{"pk":"item-1","note":"from-console"}');

  const notify = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3500);
  };

  useEffect(() => {
    api("/api/auth/me")
      .then((res) => {
        setCsrfToken(res.csrf_token);
        setUser(res.user);
      })
      .catch(() => setUser(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  const refreshTab = async (activeTab = tab) => {
    try {
      if (activeTab === "overview") {
        setOverview(await api("/api/overview"));
      } else if (activeTab === "ec2") {
        const [inst, types] = await Promise.all([api("/api/ec2/instances"), api("/api/ec2/instance-types")]);
        setEc2Instances(inst.instances || []);
        setEc2Types(types.instance_types || {});
      } else if (activeTab === "batch") {
        const [jobs, defs] = await Promise.all([api("/api/batch/jobs"), api("/api/batch/job-definitions")]);
        setBatchJobs(jobs.jobs || []);
        setBatchDefs(defs.job_definitions || []);
      } else if (activeTab === "audit") {
        const res = await api("/api/audit-logs");
        setAuditLogs(res.logs || []);
      } else if (activeTab === "aws") {
        const [b, q, p, s, d] = await Promise.all([
          api("/api/aws/s3/buckets"),
          api("/api/aws/sqs/queues"),
          api("/api/aws/ssm/parameters"),
          api("/api/aws/secrets"),
          api("/api/aws/dynamodb/tables"),
        ]);
        setBuckets(b.buckets || []);
        if (!selectedBucket && b.buckets?.length) setSelectedBucket(b.buckets[0]);
        setQueues(q.queues || []);
        if (!selectedQueue && q.queues?.length) setSelectedQueue(q.queues[0]);
        setSsmParams(p.parameters || []);
        setSecrets(s.secrets || []);
        setDynamoTables(d.tables || []);
        if (!selectedTable && d.tables?.length) setSelectedTable(d.tables[0]);
      }
    } catch (err) {
      if (err.message === "AUTH_REQUIRED") setUser(null);
      else notify(`Error: ${err.message}`);
    }
  };

  useEffect(() => {
    if (user) refreshTab(tab);
  }, [user, tab]);

  useEffect(() => {
    if (user && tab === "aws" && selectedBucket) {
      api(`/api/aws/s3/objects?bucket=${encodeURIComponent(selectedBucket)}`).then((r) => setS3Objects(r.objects || [])).catch(() => {});
    }
  }, [user, tab, selectedBucket]);

  useEffect(() => {
    if (user && tab === "aws" && selectedTable) {
      api(`/api/aws/dynamodb/items?table=${encodeURIComponent(selectedTable)}`).then((r) => setDynamoItems(r.items || [])).catch(() => {});
    }
  }, [user, tab, selectedTable]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError("");
    try {
      const res = await api("/api/auth/login", { method: "POST", body: JSON.stringify(loginForm) });
      setCsrfToken(res.csrf_token);
      setUser(res.user);
    } catch (err) {
      setLoginError(err.message);
    }
  };

  const handleLogout = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    setCsrfToken("");
    setUser(null);
  };

  if (checkingAuth) {
    return <div className="min-h-screen flex items-center justify-center text-slate-400">Loading console...</div>;
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 p-4">
        <form onSubmit={handleLogin} className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-400"><KeyRound className="w-6 h-6" /></div>
            <div>
              <h1 className="text-lg font-bold">AWS Dummy System Console</h1>
              <p className="text-xs text-slate-400">Hardened Admin Portal (Session + CSRF + TOTP 2FA)</p>
            </div>
          </div>
          {loginError && <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 text-sm">{loginError}</div>}
          <div>
            <label className="block text-xs text-slate-400 mb-1">Username</label>
            <input className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm" value={loginForm.username} onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })} required />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Password</label>
            <input type="password" className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm" value={loginForm.password} onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })} required />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">TOTP 2FA Code (6 digits)</label>
            <input className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm tracking-widest" placeholder="123456" value={loginForm.totp_code} onChange={(e) => setLoginForm({ ...loginForm, totp_code: e.target.value })} required />
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm">Sign In</button>
        </form>
      </div>
    );
  }

  const hostUrl = (port) => `${window.location.protocol}//${window.location.hostname}:${port}`;

  return (
    <div className="min-h-screen flex bg-slate-950 text-slate-100">
      {/* Sidebar */}
      <aside className="w-60 border-r border-slate-800 bg-slate-900/60 flex flex-col">
        <div className="p-4 border-b border-slate-800">
          <div className="text-sm font-bold text-amber-400">AWS Dummy Console</div>
          <div className="text-xs text-slate-400 mt-0.5">Signed in as {user}</div>
        </div>
        <nav className="flex-1 p-2 space-y-1">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition ${
                  tab === t.id ? "bg-amber-500/15 text-amber-300 font-medium" : "text-slate-300 hover:bg-slate-800/70"
                }`}
              >
                <Icon className="w-4 h-4" />
                {t.label}
              </button>
            );
          })}
        </nav>
        <div className="p-3 border-t border-slate-800">
          <button onClick={handleLogout} className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200">
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-6 overflow-y-auto">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl font-bold">{TABS.find((t) => t.id === tab)?.label}</h2>
          <button onClick={() => refreshTab(tab)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>

        {toast && <div className="mb-4 p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-sm">{toast}</div>}

        {/* OVERVIEW TAB */}
        {tab === "overview" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-xs text-slate-400">Host CPU ({overview.host.cpu_count || 0} vCPU)</div>
                <div className="text-2xl font-bold mt-1">{overview.host.cpu_percent || 0}%</div>
              </div>
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-xs text-slate-400">Host RAM</div>
                <div className="text-2xl font-bold mt-1">{overview.host.ram_used_gb || 0} / {overview.host.ram_total_gb || 0} GB</div>
              </div>
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                <div className="text-xs text-slate-400">Managed Containers</div>
                <div className="text-2xl font-bold mt-1">{overview.containers.length}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {(overview.gpus || []).map((g) =>
                g.error ? (
                  <div key="err" className="p-4 rounded-xl bg-slate-900 border border-slate-800 text-xs text-rose-400">GPU Error: {g.error}</div>
                ) : (
                  <div key={g.index} className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                    <div className="flex justify-between text-xs text-slate-400">
                      <span>GPU {g.index} — {g.name}</span>
                      <span>Util {g.gpu_util}%</span>
                    </div>
                    <div className="text-sm font-semibold mt-1">{g.vram_used_mb} / {g.vram_total_mb} MB (Free {g.vram_free_mb} MB)</div>
                    <div className="w-full h-2 bg-slate-800 rounded-full mt-2 overflow-hidden">
                      <div className="h-full bg-emerald-500" style={{ width: `${Math.round((g.vram_used_mb / g.vram_total_mb) * 100)}%` }} />
                    </div>
                  </div>
                )
              )}
            </div>

            <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-800/60 text-xs text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Container</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Health</th>
                    <th className="px-4 py-2.5">Ports</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {overview.containers.map((c) => (
                    <tr key={c.name} className="hover:bg-slate-800/30">
                      <td className="px-4 py-2.5 font-mono text-xs">{c.name}</td>
                      <td className="px-4 py-2.5"><StatusBadge status={c.status} /></td>
                      <td className="px-4 py-2.5 text-xs text-slate-300">{c.health}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-400">{(c.ports || []).slice(0, 3).join(", ")}</td>
                      <td className="px-4 py-2.5 text-right space-x-1">
                        <button
                          onClick={async () => {
                            const res = await api(`/api/containers/${c.name}/logs`);
                            setLogModal({ title: `Logs — ${c.name}`, text: res.logs });
                          }}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs"
                        >Logs</button>
                        {c.name !== "aws-dummy-system-console" && (
                          <>
                            <button onClick={async () => { await api(`/api/containers/${c.name}/restart`, { method: "POST" }); notify(`Restarted ${c.name}`); refreshTab("overview"); }} className="px-2 py-1 rounded bg-amber-500/20 text-amber-300 text-xs">Restart</button>
                            <button onClick={async () => { await api(`/api/containers/${c.name}/${c.status === "running" ? "stop" : "start"}`, { method: "POST" }); notify(`Toggled ${c.name}`); refreshTab("overview"); }} className="px-2 py-1 rounded bg-slate-800 text-xs">{c.status === "running" ? "Stop" : "Start"}</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* EC2 TAB */}
        {tab === "ec2" && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button onClick={() => setShowEc2Modal(true)} className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm">+ Launch Instance</button>
            </div>
            <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-800/60 text-xs text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Instance ID</th>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Type</th>
                    <th className="px-4 py-2.5">State</th>
                    <th className="px-4 py-2.5">SSH Port</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {ec2Instances.map((i) => (
                    <tr key={i.instance_id}>
                      <td className="px-4 py-2.5 font-mono text-xs">{i.instance_id}</td>
                      <td className="px-4 py-2.5">{i.name || "-"}</td>
                      <td className="px-4 py-2.5 text-xs">{i.instance_type} ({i.vcpus} vCPU / {i.memory_mb}MB)</td>
                      <td className="px-4 py-2.5"><StatusBadge status={i.state} /></td>
                      <td className="px-4 py-2.5 font-mono text-xs">{i.ssh_port || "-"}</td>
                      <td className="px-4 py-2.5 text-right space-x-1">
                        {i.state === "running" && (
                          <button onClick={() => setTermInstance(i.instance_id)} className="px-2 py-1 rounded bg-emerald-500/20 text-emerald-300 text-xs inline-flex items-center gap-1">
                            <Terminal className="w-3 h-3" /> Terminal
                          </button>
                        )}
                        {i.state === "running" && <button onClick={async () => { await api(`/api/ec2/instances/${i.instance_id}/stop`, { method: "POST" }); refreshTab("ec2"); }} className="px-2 py-1 rounded bg-slate-800 text-xs">Stop</button>}
                        {i.state === "stopped" && <button onClick={async () => { await api(`/api/ec2/instances/${i.instance_id}/start`, { method: "POST" }); refreshTab("ec2"); }} className="px-2 py-1 rounded bg-slate-800 text-xs">Start</button>}
                        {i.state !== "terminated" && <button onClick={async () => { await api(`/api/ec2/instances/${i.instance_id}`, { method: "DELETE" }); refreshTab("ec2"); }} className="px-2 py-1 rounded bg-rose-500/20 text-rose-300 text-xs">Terminate</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* BATCH TAB */}
        {tab === "batch" && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button onClick={() => setShowBatchModal(true)} className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm">+ Submit GPU Job</button>
            </div>
            <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-800/60 text-xs text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Job ID</th>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">GPU / VRAM</th>
                    <th className="px-4 py-2.5">Reason</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {batchJobs.map((j) => (
                    <tr key={j.job_id}>
                      <td className="px-4 py-2.5 font-mono text-xs">{j.job_id}</td>
                      <td className="px-4 py-2.5">{j.job_name}</td>
                      <td className="px-4 py-2.5"><StatusBadge status={j.status} /></td>
                      <td className="px-4 py-2.5 text-xs">GPU {j.assigned_gpu_id ?? "-"} / {j.required_vram_mb} MB</td>
                      <td className="px-4 py-2.5 text-xs text-slate-400">{j.status_reason}</td>
                      <td className="px-4 py-2.5 text-right space-x-1">
                        {j.log_s3_uri && (
                          <button onClick={async () => { const r = await api(`/api/batch/jobs/${j.job_id}/logs`); setLogModal({ title: `Batch Logs — ${j.job_id}`, text: r.logs }); }} className="px-2 py-1 rounded bg-slate-800 text-xs">Logs</button>
                        )}
                        {(j.status === "RUNNABLE" || j.status === "RUNNING") && (
                          <button onClick={async () => { await api(`/api/batch/jobs/${j.job_id}/cancel`, { method: "POST" }); refreshTab("batch"); }} className="px-2 py-1 rounded bg-rose-500/20 text-rose-300 text-xs">Cancel</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* AWS RESOURCES TAB */}
        {tab === "aws" && (
          <div className="space-y-4">
            <div className="flex gap-2">
              {["s3", "sqs", "ssm", "dynamodb"].map((st) => (
                <button key={st} onClick={() => setAwsSubTab(st)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold uppercase ${awsSubTab === st ? "bg-amber-500 text-slate-950" : "bg-slate-800 text-slate-300"}`}>{st}</button>
              ))}
            </div>

            {awsSubTab === "s3" && (
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                <div className="flex items-center gap-2">
                  <select className="px-3 py-1.5 rounded bg-slate-950 border border-slate-700 text-sm" value={selectedBucket} onChange={(e) => setSelectedBucket(e.target.value)}>
                    {buckets.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                  <input className="px-3 py-1.5 rounded bg-slate-950 border border-slate-700 text-sm" placeholder="key" value={s3Upload.key} onChange={(e) => setS3Upload({ ...s3Upload, key: e.target.value })} />
                  <input className="flex-1 px-3 py-1.5 rounded bg-slate-950 border border-slate-700 text-sm" placeholder="content" value={s3Upload.content} onChange={(e) => setS3Upload({ ...s3Upload, content: e.target.value })} />
                  <button onClick={async () => { await api("/api/aws/s3/objects", { method: "POST", body: JSON.stringify({ bucket: selectedBucket, ...s3Upload }) }); notify("Uploaded S3 object"); setS3Objects((await api(`/api/aws/s3/objects?bucket=${encodeURIComponent(selectedBucket)}`)).objects || []); }} className="px-3 py-1.5 rounded bg-amber-500 text-slate-950 text-xs font-semibold">Upload</button>
                </div>
                <div className="divide-y divide-slate-800 text-xs">
                  {s3Objects.map((o) => (
                    <div key={o.key} className="py-2 flex justify-between items-center">
                      <span className="font-mono">{o.key} ({o.size} B)</span>
                      <button onClick={async () => { await api(`/api/aws/s3/objects?bucket=${encodeURIComponent(selectedBucket)}&key=${encodeURIComponent(o.key)}`, { method: "DELETE" }); setS3Objects((await api(`/api/aws/s3/objects?bucket=${encodeURIComponent(selectedBucket)}`)).objects || []); }} className="text-rose-400 hover:underline">Delete</button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {awsSubTab === "sqs" && (
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                <select className="w-full px-3 py-1.5 rounded bg-slate-950 border border-slate-700 text-sm" value={selectedQueue} onChange={(e) => setSelectedQueue(e.target.value)}>
                  {queues.map((q) => <option key={q} value={q}>{q}</option>)}
                </select>
                <div className="flex gap-2">
                  <input className="flex-1 px-3 py-1.5 rounded bg-slate-950 border border-slate-700 text-sm font-mono" value={sqsMsg} onChange={(e) => setSqsMsg(e.target.value)} />
                  <button onClick={async () => { await api("/api/aws/sqs/send", { method: "POST", body: JSON.stringify({ queue_url: selectedQueue, message_body: sqsMsg }) }); notify("Sent SQS message"); }} className="px-3 py-1.5 rounded bg-amber-500 text-slate-950 text-xs font-semibold">Send</button>
                  <button onClick={async () => { const r = await api("/api/aws/sqs/receive", { method: "POST", body: JSON.stringify({ queue_url: selectedQueue }) }); setSqsReceived(r.messages || []); }} className="px-3 py-1.5 rounded bg-slate-800 text-xs">Receive</button>
                </div>
                {sqsReceived.length > 0 && <pre className="p-3 rounded bg-slate-950 text-xs overflow-x-auto">{JSON.stringify(sqsReceived, null, 2)}</pre>}
              </div>
            )}

            {awsSubTab === "ssm" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                  <h4 className="font-semibold text-sm">SSM Parameter Store</h4>
                  <div className="flex gap-2">
                    <input className="flex-1 px-2 py-1 rounded bg-slate-950 border border-slate-700 text-xs" value={ssmForm.name} onChange={(e) => setSsmForm({ ...ssmForm, name: e.target.value })} />
                    <input className="flex-1 px-2 py-1 rounded bg-slate-950 border border-slate-700 text-xs" value={ssmForm.value} onChange={(e) => setSsmForm({ ...ssmForm, value: e.target.value })} />
                    <button onClick={async () => { await api("/api/aws/ssm/parameters", { method: "POST", body: JSON.stringify(ssmForm) }); refreshTab("aws"); }} className="px-3 py-1 rounded bg-amber-500 text-slate-950 text-xs font-semibold">Save</button>
                  </div>
                  {ssmParams.map((p) => <div key={p.name} className="text-xs font-mono text-slate-300">{p.name} = {p.value}</div>)}
                </div>
                <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                  <h4 className="font-semibold text-sm">Secrets Manager</h4>
                  <div className="flex gap-2">
                    <input className="flex-1 px-2 py-1 rounded bg-slate-950 border border-slate-700 text-xs" value={secretForm.name} onChange={(e) => setSecretForm({ ...secretForm, name: e.target.value })} />
                    <input className="flex-1 px-2 py-1 rounded bg-slate-950 border border-slate-700 text-xs" value={secretForm.secret_string} onChange={(e) => setSecretForm({ ...secretForm, secret_string: e.target.value })} />
                    <button onClick={async () => { await api("/api/aws/secrets", { method: "POST", body: JSON.stringify(secretForm) }); refreshTab("aws"); }} className="px-3 py-1 rounded bg-amber-500 text-slate-950 text-xs font-semibold">Save</button>
                  </div>
                  {secrets.map((s) => <div key={s.name} className="text-xs font-mono text-slate-300">{s.name}</div>)}
                </div>
              </div>
            )}

            {awsSubTab === "dynamodb" && (
              <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                <select className="px-3 py-1.5 rounded bg-slate-950 border border-slate-700 text-sm" value={selectedTable} onChange={(e) => setSelectedTable(e.target.value)}>
                  {dynamoTables.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <div className="flex gap-2">
                  <input className="flex-1 px-3 py-1.5 rounded bg-slate-950 border border-slate-700 text-xs font-mono" value={dynamoItemJson} onChange={(e) => setDynamoItemJson(e.target.value)} />
                  <button onClick={async () => { await api("/api/aws/dynamodb/items", { method: "POST", body: JSON.stringify({ table_name: selectedTable, item: JSON.parse(dynamoItemJson) }) }); setDynamoItems((await api(`/api/aws/dynamodb/items?table=${encodeURIComponent(selectedTable)}`)).items || []); }} className="px-3 py-1.5 rounded bg-amber-500 text-slate-950 text-xs font-semibold">Put Item</button>
                </div>
                <pre className="p-3 rounded bg-slate-950 text-xs overflow-x-auto">{JSON.stringify(dynamoItems, null, 2)}</pre>
              </div>
            )}
          </div>
        )}

        {/* QUICK LINKS TAB */}
        {tab === "links" && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {QUICK_LINKS.map((l) => (
              <a key={l.name} href={hostUrl(l.port)} target="_blank" rel="noreferrer" className="p-4 rounded-xl bg-slate-900 border border-slate-800 hover:border-amber-500/50 transition block">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm">{l.name}</span>
                  <ExternalLink className="w-4 h-4 text-amber-400" />
                </div>
                <div className="text-xs text-slate-400 mt-1">{l.desc}</div>
                <div className="text-xs font-mono text-amber-300 mt-2">:{l.port}</div>
              </a>
            ))}
          </div>
        )}

        {/* AUDIT LOGS TAB */}
        {tab === "audit" && (
          <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-800/60 text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Time</th>
                  <th className="px-4 py-2.5">User / IP</th>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">Target</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 text-xs">
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2 font-mono text-slate-400">{l.created_at}</td>
                    <td className="px-4 py-2">{l.username} ({l.client_ip})</td>
                    <td className="px-4 py-2 font-mono">{l.action}</td>
                    <td className="px-4 py-2 font-mono text-slate-300">{l.target}</td>
                    <td className="px-4 py-2"><StatusBadge status={l.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>

      {/* Modals */}
      {logModal && (
        <Modal title={logModal.title} onClose={() => setLogModal(null)} wide>
          <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono whitespace-pre-wrap max-h-[65vh] overflow-y-auto">{logModal.text || "(empty)"}</pre>
        </Modal>
      )}

      {termInstance && <WebTerminalModal instanceId={termInstance} onClose={() => setTermInstance(null)} />}

      {showEc2Modal && (
        <Modal title="Launch EC2 Instance" onClose={() => setShowEc2Modal(false)}>
          <div className="space-y-3">
            <input className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-sm" placeholder="Instance Name" value={ec2Form.name} onChange={(e) => setEc2Form({ ...ec2Form, name: e.target.value })} />
            <select className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-sm" value={ec2Form.instance_type} onChange={(e) => setEc2Form({ ...ec2Form, instance_type: e.target.value })}>
              {Object.keys(ec2Types).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <textarea className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-xs font-mono" rows={3} placeholder="UserData script (optional)" value={ec2Form.user_data} onChange={(e) => setEc2Form({ ...ec2Form, user_data: e.target.value })} />
            <button onClick={async () => { await api("/api/ec2/instances", { method: "POST", body: JSON.stringify(ec2Form) }); setShowEc2Modal(false); refreshTab("ec2"); notify("EC2 instance launched"); }} className="w-full py-2 rounded bg-amber-500 text-slate-950 font-semibold text-sm">Launch</button>
          </div>
        </Modal>
      )}

      {showBatchModal && (
        <Modal title="Submit GPU Batch Job" onClose={() => setShowBatchModal(false)}>
          <div className="space-y-3">
            <input className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-sm" placeholder="Job Name" value={batchForm.job_name} onChange={(e) => setBatchForm({ ...batchForm, job_name: e.target.value })} />
            <input className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-sm" placeholder="Docker Image" value={batchForm.image} onChange={(e) => setBatchForm({ ...batchForm, image: e.target.value })} />
            <input className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-sm font-mono" placeholder="Command" value={batchForm.command} onChange={(e) => setBatchForm({ ...batchForm, command: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" className="px-3 py-2 rounded bg-slate-950 border border-slate-700 text-sm" placeholder="GPUs" value={batchForm.gpus} onChange={(e) => setBatchForm({ ...batchForm, gpus: Number(e.target.value) })} />
              <input type="number" className="px-3 py-2 rounded bg-slate-950 border border-slate-700 text-sm" placeholder="Required VRAM (MB)" value={batchForm.required_vram_mb} onChange={(e) => setBatchForm({ ...batchForm, required_vram_mb: Number(e.target.value) })} />
            </div>
            <button
              onClick={async () => {
                await api("/api/batch/jobs", {
                  method: "POST",
                  body: JSON.stringify({ ...batchForm, command: batchForm.command.split(" ").filter(Boolean) }),
                });
                setShowBatchModal(false);
                refreshTab("batch");
                notify("Batch job submitted");
              }}
              className="w-full py-2 rounded bg-amber-500 text-slate-950 font-semibold text-sm"
            >Submit Job</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
