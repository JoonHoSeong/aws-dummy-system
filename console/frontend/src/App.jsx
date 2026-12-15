import React, { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import {
  Activity,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Cloud,
  Cpu,
  Database,
  Globe,
  HardDrive,
  Info,
  KeyRound,
  LayoutGrid,
  LogOut,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import { api, setCsrfToken } from "./api";
import AwsExtendedTab from "./tabs/AwsExtendedTab";
import DataCacheTab from "./tabs/DataCacheTab";
import ExtendedCloudTab from "./tabs/ExtendedCloudTab";

const TABS = [
  { id: "overview", label: "Console Home", icon: Activity },
  { id: "ec2", label: "EC2", icon: Server },
  { id: "batch", label: "AWS Batch (GPU)", icon: Cpu },
  { id: "aws", label: "LocalStack & S3", icon: Cloud },
  { id: "data", label: "RDS / AGE / Valkey", icon: HardDrive },
  { id: "extended", label: "Extended Services", icon: Database },
  { id: "audit", label: "CloudTrail / Audit", icon: ShieldCheck },
];

const RECENTLY_VISITED = [
  { name: "EC2", desc: "Virtual Servers & SSH", tab: "ec2", icon: Server },
  { name: "AWS Batch (GPU)", desc: "NVML GPU Waiting Queue", tab: "batch", icon: Cpu },
  { name: "Amazon S3", desc: "MinIO Object Storage", tab: "aws", sub: "s3", icon: HardDrive },
  { name: "RDS / AGE", desc: "PostgreSQL 16 + Cypher", tab: "data", icon: Database },
  { name: "AWS Lambda", desc: "Serverless Functions", tab: "aws", sub: "lambda", icon: Cloud },
  { name: "AWS KMS", desc: "Key Management & Crypto", tab: "aws", sub: "kms", icon: KeyRound },
  { name: "OpenSearch", desc: "Full-Text & Vector", tab: "extended", sub: "opensearch", icon: Search },
  { name: "MSK (Kafka)", desc: "KRaft Event Streaming", tab: "extended", sub: "kafka", icon: Activity },
];

const SERVICE_CATALOG = [
  { group: "Compute", items: [
    { name: "EC2 Instances", desc: "Virtual servers, SSH, EBS, AMIs", tab: "ec2" },
    { name: "AWS Batch (GPU)", desc: "NVML GPU waiting queue & jobs", tab: "batch" },
    { name: "AWS Lambda", desc: "Serverless Python functions", tab: "aws", sub: "lambda" },
    { name: "Amazon ECR", desc: "Private container registry", tab: "extended", sub: "ecr" },
  ]},
  { group: "Storage & Database", items: [
    { name: "Amazon S3 (MinIO)", desc: "Object storage buckets & files", tab: "aws", sub: "s3" },
    { name: "Amazon RDS / Neptune", desc: "PostgreSQL 16 + AGE + pgvector", tab: "data" },
    { name: "Amazon ElastiCache", desc: "Valkey / Redis cache & Pub/Sub", tab: "data" },
    { name: "Amazon DynamoDB", desc: "NoSQL key-value tables", tab: "aws", sub: "dynamodb" },
  ]},
  { group: "App Integration", items: [
    { name: "Amazon SQS", desc: "Managed FIFO & standard queues", tab: "aws", sub: "sqs" },
    { name: "Amazon SNS", desc: "Pub/Sub topics & notifications", tab: "aws", sub: "sns" },
    { name: "EventBridge / StepFn", desc: "Event bus & state machines", tab: "aws", sub: "events" },
    { name: "Amazon SES (Mailpit)", desc: "Email sending & inbox UI", tab: "extended", sub: "mailpit" },
  ]},
  { group: "Analytics & AI", items: [
    { name: "Amazon OpenSearch", desc: "Full-text & vector search", tab: "extended", sub: "opensearch" },
    { name: "Amazon MSK (Kafka)", desc: "KRaft event streaming", tab: "extended", sub: "kafka" },
    { name: "Amazon Athena (Trino)", desc: "Distributed SQL queries", tab: "extended", sub: "trino" },
    { name: "Amazon Bedrock (LiteLLM)", desc: "Local vLLM model gateway", tab: "extended", sub: "bedrock" },
  ]},
  { group: "Security & Ops", items: [
    { name: "AWS KMS", desc: "Key management & encryption", tab: "aws", sub: "kms" },
    { name: "SSM & Secrets Manager", desc: "Parameters & secrets", tab: "aws", sub: "ssm" },
    { name: "CloudWatch / X-Ray", desc: "Metrics, logs & observability", tab: "aws", sub: "cw" },
    { name: "CloudTrail / Audit Logs", desc: "Console security audit trail", tab: "audit" },
  ]},
];

const ALL_SERVICES = SERVICE_CATALOG.flatMap((g) => g.items.map((i) => ({ ...i, group: g.group })));

const CONTEXT_NAV = {
  ec2: {
    title: "EC2 Dashboard",
    items: [
      { label: "Instances", action: "ec2_list" },
      { label: "AMIs (Snapshots)", action: "ec2_amis" },
      { label: "Launch Instance", action: "ec2_launch" },
    ],
    endpoint: "http://127.0.0.1:8089",
    cli: "curl http://127.0.0.1:8089/v1/instances",
    related: [{ name: "AWS Batch (GPU)", tab: "batch" }, { name: "CloudTrail / Audit", tab: "audit" }],
  },
  batch: {
    title: "AWS Batch (GPU)",
    items: [
      { label: "Jobs Queue", action: "batch_jobs" },
      { label: "Job Definitions", action: "batch_defs" },
      { label: "Submit New Job", action: "batch_submit" },
    ],
    endpoint: "http://127.0.0.1:8088",
    cli: "curl http://127.0.0.1:8088/v1/jobs",
    related: [{ name: "Amazon S3 (Logs)", tab: "aws", sub: "s3" }, { name: "EC2", tab: "ec2" }],
  },
  aws: {
    title: "LocalStack & S3",
    items: [
      { label: "S3 Buckets (MinIO)", sub: "s3" },
      { label: "SQS Queues", sub: "sqs" },
      { label: "SNS Topics", sub: "sns" },
      { label: "Lambda Functions", sub: "lambda" },
      { label: "EventBridge / StepFn", sub: "events" },
      { label: "KMS Keys", sub: "kms" },
      { label: "CloudWatch", sub: "cw" },
      { label: "Kinesis / Firehose", sub: "kinesis" },
      { label: "SSM & Secrets", sub: "ssm" },
      { label: "DynamoDB", sub: "dynamodb" },
      { label: "IAM / APIGW / SES", sub: "iam" },
      { label: "Service Matrix (21)", sub: "health" },
    ],
    endpoint: "http://127.0.0.1:4566 (MinIO :9000)",
    cli: "aws --endpoint-url=http://127.0.0.1:4566 sqs list-queues",
    related: [{ name: "SES Inbox (Mailpit)", tab: "extended", sub: "mailpit" }, { name: "RDS / AGE", tab: "data" }],
  },
  data: {
    title: "Databases & Cache",
    items: [
      { label: "PostgreSQL 16 + AGE", action: "data_pg" },
      { label: "Valkey / Redis", action: "data_redis" },
    ],
    endpoint: "PG :5433 | Valkey :6379",
    cli: "psql -h 127.0.0.1 -p 5433 -U postgres -d bio_coscientist",
    related: [{ name: "Amazon Athena (Trino)", tab: "extended", sub: "trino" }, { name: "OpenSearch", tab: "extended", sub: "opensearch" }],
  },
  extended: {
    title: "Extended Cloud (15)",
    items: [
      { label: "Service Health & UIs", sub: "health" },
      { label: "OpenSearch", sub: "opensearch" },
      { label: "Kafka (MSK)", sub: "kafka" },
      { label: "Trino (Athena)", sub: "trino" },
      { label: "Bedrock (LiteLLM)", sub: "bedrock" },
      { label: "ECR (Registry)", sub: "ecr" },
      { label: "SES Inbox (Mailpit)", sub: "mailpit" },
    ],
    endpoint: "Keycloak :8180 | Grafana :3000 | Trino :8080",
    cli: "curl http://127.0.0.1:9200/_cluster/health",
    related: [{ name: "LocalStack & S3", tab: "aws", sub: "s3" }, { name: "Console Home", tab: "overview" }],
  },
  audit: {
    title: "CloudTrail / Audit",
    items: [{ label: "Event History", action: "audit_refresh" }],
    endpoint: "PostgreSQL public.console_audit_logs",
    cli: "GET /api/audit-logs?limit=100",
    related: [{ name: "Console Home", tab: "overview" }, { name: "AWS KMS", tab: "aws", sub: "kms" }],
  },
  overview: {
    title: "Console Home",
    items: [
      { label: "EC2 Instances", tab: "ec2" },
      { label: "AWS Batch (GPU)", tab: "batch" },
      { label: "S3 Buckets", tab: "aws", sub: "s3" },
      { label: "RDS / AGE / Valkey", tab: "data" },
      { label: "Extended Services (15)", tab: "extended", sub: "health" },
    ],
    endpoint: "Console :8090 | 24 Containers Active",
    cli: "./scripts/verify_infra.sh",
    related: [{ name: "LocalStack (21)", tab: "aws", sub: "health" }, { name: "CloudTrail / Audit", tab: "audit" }],
  },
};

function StatusBadge({ status }) {
  const s = (status || "").toLowerCase();
  const cls =
    s === "running" || s === "succeeded" || s === "healthy" || s === "success"
      ? "bg-emerald-50 text-emerald-700 border-emerald-300"
      : s === "runnable" || s === "starting"
      ? "bg-amber-50 text-amber-700 border-amber-300"
      : "bg-rose-50 text-rose-700 border-rose-300";
  return <span className={`px-2 py-0.5 text-xs font-semibold rounded border ${cls}`}>{status}</span>;
}

function Modal({ title, onClose, children, wide = false }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className={`bg-white border border-slate-300 rounded-lg shadow-2xl w-full ${wide ? "max-w-4xl" : "max-w-lg"} max-h-[88vh] flex flex-col text-slate-900`}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50 rounded-t-lg">
          <h3 className="font-bold text-slate-900">{title}</h3>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-900"><X className="w-5 h-5" /></button>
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
      theme: { background: "#0f172a", foreground: "#f8fafc" },
      fontSize: 13,
      rows: 22,
    });
    term.open(termRef.current);

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/ec2/${instanceId}/terminal`);

    ws.onopen = () => term.writeln(`\x1b[32mConnected to EC2 Instance ${instanceId}\x1b[0m`);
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
    <Modal title={`EC2 Instance Connect — ${instanceId}`} onClose={onClose} wide>
      <div ref={termRef} className="rounded overflow-hidden border border-slate-300 p-1 bg-[#0f172a]" />
    </Modal>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [loginForm, setLoginForm] = useState({ username: "admin", password: "", totp_code: "" });
  const [loginError, setLoginError] = useState("");
  const [tab, setTab] = useState("overview");
  const [subTarget, setSubTarget] = useState({ aws: "s3", extended: "health" });
  const [showMegaMenu, setShowMegaMenu] = useState(false);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [connectInfo, setConnectInfo] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [toast, setToast] = useState("");

  const [overview, setOverview] = useState({ host: {}, gpus: [], containers: [] });
  const [ec2Instances, setEc2Instances] = useState([]);
  const [ec2Types, setEc2Types] = useState({});
  const [ec2Amis, setEc2Amis] = useState([]);
  const [batchJobs, setBatchJobs] = useState([]);
  const [batchDefs, setBatchDefs] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);

  const [logModal, setLogModal] = useState(null);
  const [termInstance, setTermInstance] = useState(null);
  const [showEc2Modal, setShowEc2Modal] = useState(false);
  const [ec2Form, setEc2Form] = useState({ name: "", instance_type: "t3.micro", ami_id: "ami-bio-ubuntu2404", user_data: "" });
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchForm, setBatchForm] = useState({
    job_name: "gpu-job",
    image: "nvidia/cuda:12.8.1-base-ubuntu24.04",
    command: "nvidia-smi -L",
    gpus: 1,
    required_vram_mb: 2048,
    priority: 0,
  });
  const [showDefModal, setShowDefModal] = useState(false);
  const [defForm, setDefForm] = useState({
    name: "bio-gpu-def",
    image: "nvidia/cuda:12.8.1-base-ubuntu24.04",
    default_command: "nvidia-smi -L",
    default_gpus: 1,
    min_vram_mb: 2048,
  });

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
        const [inst, types, amis] = await Promise.all([
          api("/api/ec2/instances"),
          api("/api/ec2/instance-types"),
          api("/api/ec2/amis"),
        ]);
        setEc2Instances(inst.instances || []);
        setEc2Types(types.instance_types || {});
        setEc2Amis(amis.amis || []);
      } else if (activeTab === "batch") {
        const [jobs, defs] = await Promise.all([api("/api/batch/jobs"), api("/api/batch/job-definitions")]);
        setBatchJobs(jobs.jobs || []);
        setBatchDefs(defs.job_definitions || []);
      } else if (activeTab === "audit") {
        const res = await api("/api/audit-logs");
        setAuditLogs(res.logs || []);
      }
    } catch (err) {
      if (err.message === "AUTH_REQUIRED") setUser(null);
      else notify(`Error: ${err.message}`);
    }
  };

  useEffect(() => {
    if (user) {
      refreshTab(tab);
      if (!connectInfo) {
        api("/api/connect-info").then(setConnectInfo).catch(() => {});
      }
    }
  }, [user, tab]);

  const navigateService = (svc) => {
    if (svc.sub && (svc.tab === "aws" || svc.tab === "extended")) {
      setSubTarget((prev) => ({ ...prev, [svc.tab]: svc.sub }));
    }
    if (svc.tab) setTab(svc.tab);
    setShowMegaMenu(false);
    setSearchQuery("");
  };

  const handleContextItem = (item) => {
    if (item.tab) {
      navigateService(item);
      return;
    }
    if (item.sub && (tab === "aws" || tab === "extended")) {
      setSubTarget((prev) => ({ ...prev, [tab]: item.sub }));
      return;
    }
    if (item.action === "ec2_launch") setShowEc2Modal(true);
    else if (item.action === "batch_submit") setShowBatchModal(true);
    else if (item.action === "batch_defs") setShowDefModal(true);
    else refreshTab(tab);
  };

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
    return <div className="min-h-screen flex items-center justify-center bg-[#f2f3f3] text-slate-600">Loading AWS Management Console...</div>;
  }

  if (!user) {
    return (
      <div className="min-h-screen flex flex-col bg-[#f2f3f3]">
        <header className="h-11 bg-[#0f1b2a] text-white px-6 flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm">
            <span className="px-2 py-0.5 rounded bg-[#ec7211] text-white text-xs font-extrabold">aws</span>
            <span>Management Console</span>
          </div>
          <span className="text-xs text-slate-300">Asia Pacific (Seoul) ap-northeast-2</span>
        </header>
        <div className="flex-1 flex items-center justify-center p-4">
          <form onSubmit={handleLogin} className="w-full max-w-md bg-white border border-slate-300 rounded-lg p-7 shadow-md space-y-4">
            <div className="flex items-center gap-3 border-b border-slate-200 pb-4">
              <div className="p-2.5 rounded bg-[#ec7211]/15 text-[#ec7211]"><KeyRound className="w-6 h-6" /></div>
              <div>
                <h1 className="text-lg font-bold text-slate-900">Sign in as IAM Admin</h1>
                <p className="text-xs text-slate-500">Protected by Redis Session, CSRF & TOTP MFA</p>
              </div>
            </div>
            {loginError && <div className="p-3 rounded bg-rose-50 border border-rose-300 text-rose-700 text-xs font-medium">{loginError}</div>}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">IAM user name</label>
              <input className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm focus:outline-none focus:border-[#0972d3]" value={loginForm.username} onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })} required />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
              <input type="password" className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm focus:outline-none focus:border-[#0972d3]" value={loginForm.password} onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })} required />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">MFA / TOTP code (6 digits)</label>
              <input className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm tracking-widest focus:outline-none focus:border-[#0972d3]" placeholder="123456" value={loginForm.totp_code} onChange={(e) => setLoginForm({ ...loginForm, totp_code: e.target.value })} required />
            </div>
            <button type="submit" className="w-full py-2.5 rounded bg-[#ec7211] hover:bg-[#eb5f07] text-white font-bold text-sm transition">Sign in</button>
          </form>
        </div>
      </div>
    );
  }

  const filteredServices = searchQuery.trim()
    ? ALL_SERVICES.filter((s) => `${s.name} ${s.desc} ${s.group}`.toLowerCase().includes(searchQuery.toLowerCase()))
    : [];
  const ctx = CONTEXT_NAV[tab] || CONTEXT_NAV.overview;
  const activeHost = connectInfo?.public_host || window.location.hostname;

  return (
    <div className="min-h-screen flex flex-col bg-[#f2f3f3] text-[#16191f]">
      {/* AWS Global Top Bar (#0f1b2a) */}
      <header className="h-11 bg-[#0f1b2a] text-white px-4 flex items-center justify-between relative z-40">
        <div className="flex items-center gap-3">
          <button onClick={() => setTab("overview")} className="flex items-center gap-2 font-bold text-sm">
            <span className="px-2 py-0.5 rounded bg-[#ec7211] text-white text-xs font-extrabold tracking-wide">aws</span>
          </button>
          <button
            onClick={() => {
              setSearchQuery("");
              setShowMegaMenu((v) => !v);
            }}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded hover:bg-[#1e293b] text-xs font-semibold"
          >
            <LayoutGrid className="w-4 h-4" />
            Services
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          <div className="relative w-60 md:w-80">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              value={searchQuery}
              onFocus={() => setShowMegaMenu(false)}
              onChange={(e) => {
                setShowMegaMenu(false);
                setSearchQuery(e.target.value);
              }}
              placeholder="Search [services, features...]"
              className="w-full pl-8 pr-3 py-1 rounded bg-[#162235] border border-slate-600 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-[#ec7211]"
            />
            {filteredServices.length > 0 && (
              <div className="absolute left-0 right-0 mt-1 bg-white text-slate-900 border border-slate-300 rounded shadow-xl max-h-72 overflow-y-auto z-50">
                {filteredServices.map((s) => (
                  <button
                    key={s.name}
                    onClick={() => navigateService(s)}
                    className="w-full text-left px-3 py-2 hover:bg-slate-100 border-b border-slate-100 last:border-0"
                  >
                    <div className="text-xs font-bold text-[#0972d3]">{s.name}</div>
                    <div className="text-[11px] text-slate-500">{s.group} — {s.desc}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <div className="hidden lg:flex items-center gap-1 text-slate-200">
            <Globe className="w-3.5 h-3.5 text-[#ec7211]" />
            <span>Seoul (ap-northeast-2)</span>
          </div>
          <span className="hidden sm:inline px-2 py-0.5 rounded bg-[#1e293b] text-slate-100 font-medium">{user} @ 0000-0000-0000</span>
          <button
            onClick={() => setShowConnectModal(true)}
            className="px-2.5 py-1 rounded bg-[#ec7211] hover:bg-[#eb5f07] text-white font-bold text-xs"
          >
            Connect / SDK
          </button>
          <button
            onClick={() => setShowRightPanel((v) => !v)}
            className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[#1e293b] text-slate-200"
            title="Toggle Service Sub-Menu & Inspector"
          >
            {showRightPanel ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
            <span className="hidden md:inline">Details</span>
          </button>
          <button onClick={handleLogout} className="flex items-center gap-1 text-slate-300 hover:text-white">
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>

        {showMegaMenu && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setShowMegaMenu(false)} />
            <div className="absolute left-4 top-11 w-[92vw] max-w-4xl bg-white text-slate-900 border border-slate-300 rounded-b-lg shadow-2xl p-5 grid grid-cols-2 md:grid-cols-5 gap-4 z-50">
              {SERVICE_CATALOG.map((cat) => (
                <div key={cat.group} className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200 pb-1">{cat.group}</div>
                  {cat.items.map((svc) => (
                    <button
                      key={svc.name}
                      onClick={() => navigateService(svc)}
                      className="block w-full text-left hover:bg-slate-50 p-1 rounded"
                    >
                      <div className="text-xs font-semibold text-[#0972d3] hover:underline">{svc.name}</div>
                      <div className="text-[11px] text-slate-500">{svc.desc}</div>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </>
        )}
      </header>

      {/* 3-Pane AWS Cloudscape Body */}
      <div className="flex-1 flex min-h-0">
        {/* Left Contextual Navigation Sidebar */}
        <aside className="w-56 border-r border-slate-300 bg-white flex flex-col shrink-0">
          {tab !== "overview" && (
            <button
              onClick={() => setTab("overview")}
              className="flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-[#0972d3] hover:bg-slate-50 border-b border-slate-200"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> All services (Console Home)
            </button>
          )}
          <div className="px-3 py-2.5 border-b border-slate-200 text-xs font-bold text-slate-800 bg-slate-50">
            {tab === "overview" ? "AWS Services" : ctx.title}
          </div>
          <nav className="flex-1 p-2 space-y-0.5 overflow-y-auto">
            {tab === "overview"
              ? TABS.map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      onClick={() => setTab(t.id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded text-xs transition ${
                        tab === t.id
                          ? "bg-[#e8f3fc] text-[#0972d3] font-bold border-l-4 border-[#0972d3]"
                          : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      {t.label}
                    </button>
                  );
                })
              : ctx.items.map((item) => {
                  const active = item.sub && subTarget[tab] === item.sub;
                  return (
                    <button
                      key={item.label}
                      onClick={() => handleContextItem(item)}
                      className={`w-full text-left px-3 py-2 rounded text-xs transition ${
                        active
                          ? "bg-[#e8f3fc] text-[#0972d3] font-bold border-l-4 border-[#0972d3]"
                          : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
          </nav>
          <div className="p-3 border-t border-slate-200 text-[11px] text-slate-500">
            AWS Dummy System v1.3.0<br />42 Services / 24 Containers
          </div>
        </aside>

        {/* Center Main Workspace */}
        <main className="flex-1 p-6 overflow-y-auto min-w-0">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-1.5">
            <button onClick={() => setTab("overview")} className="hover:underline text-[#0972d3]">AWS Console</button>
            <ChevronRight className="w-3.5 h-3.5" />
            <span className="font-semibold text-slate-800">{TABS.find((t) => t.id === tab)?.label}</span>
          </div>

          <div className="flex items-center justify-between mb-5">
            <h2 className="text-2xl font-bold text-slate-900">{TABS.find((t) => t.id === tab)?.label}</h2>
            <button onClick={() => refreshTab(tab)} className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700">
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>

          {toast && <div className="mb-4 p-3 rounded bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-semibold">{toast}</div>}

          {tab === "overview" && (
            <div className="space-y-6">
              {/* Recently Visited AWS Widget */}
              <div className="p-4 rounded-lg bg-white border border-slate-300 shadow-sm">
                <h3 className="text-sm font-bold text-slate-900 mb-3">Recently visited</h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {RECENTLY_VISITED.map((r) => {
                    const Icon = r.icon;
                    return (
                      <button
                        key={r.name}
                        onClick={() => navigateService(r)}
                        className="p-3 rounded border border-slate-200 hover:border-[#0972d3] hover:bg-slate-50 text-left transition flex items-start gap-2.5"
                      >
                        <div className="p-1.5 rounded bg-[#ec7211]/10 text-[#ec7211]"><Icon className="w-4 h-4" /></div>
                        <div>
                          <div className="text-xs font-bold text-[#0972d3]">{r.name}</div>
                          <div className="text-[11px] text-slate-500">{r.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* AWS Health & Compute Capacity Widgets */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-lg bg-white border border-slate-300 shadow-sm">
                  <div className="text-xs font-semibold text-slate-500">Host Compute ({overview.host.cpu_count || 0} vCPU)</div>
                  <div className="text-2xl font-bold text-slate-900 mt-1">{overview.host.cpu_percent || 0}% CPU</div>
                  <div className="text-xs text-slate-500 mt-1">RAM {overview.host.ram_used_gb || 0} / {overview.host.ram_total_gb || 0} GB</div>
                </div>
                <div className="p-4 rounded-lg bg-white border border-slate-300 shadow-sm">
                  <div className="text-xs font-semibold text-slate-500">AWS Health (Local)</div>
                  <div className="text-2xl font-bold text-emerald-700 mt-1">0 Open Issues</div>
                  <div className="text-xs text-slate-500 mt-1">All {overview.containers.length} managed containers active</div>
                </div>
                <div className="p-4 rounded-lg bg-white border border-slate-300 shadow-sm">
                  <div className="text-xs font-semibold text-slate-500">Active GPU Accelerators</div>
                  <div className="text-2xl font-bold text-slate-900 mt-1">{(overview.gpus || []).length} x RTX PRO 6000</div>
                  <div className="text-xs text-slate-500 mt-1">Batch Worker Pool: GPU 0, 1</div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {(overview.gpus || []).map((g) =>
                  g.error ? (
                    <div key="err" className="p-4 rounded-lg bg-white border border-slate-300 text-xs text-rose-600">GPU Error: {g.error}</div>
                  ) : (
                    <div key={g.index} className="p-4 rounded-lg bg-white border border-slate-300 shadow-sm">
                      <div className="flex justify-between text-xs text-slate-600 font-medium">
                        <span>GPU {g.index} — {g.name}</span>
                        <span>Util {g.gpu_util}%</span>
                      </div>
                      <div className="text-sm font-bold text-slate-900 mt-1">{g.vram_used_mb} / {g.vram_total_mb} MB (Free {g.vram_free_mb} MB)</div>
                      <div className="w-full h-2 bg-slate-200 rounded-full mt-2 overflow-hidden">
                        <div className="h-full bg-[#ec7211]" style={{ width: `${Math.round((g.vram_used_mb / g.vram_total_mb) * 100)}%` }} />
                      </div>
                    </div>
                  )
                )}
              </div>

              <div className="rounded-lg bg-white border border-slate-300 shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 font-bold text-sm text-slate-900">
                  Managed Service Containers ({overview.containers.length})
                </div>
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5">Service Container</th>
                      <th className="px-4 py-2.5">State</th>
                      <th className="px-4 py-2.5">Health</th>
                      <th className="px-4 py-2.5">Ports</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {overview.containers.map((c) => (
                      <tr key={c.name} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono text-xs font-semibold text-[#0972d3]">{c.name}</td>
                        <td className="px-4 py-2.5"><StatusBadge status={c.status} /></td>
                        <td className="px-4 py-2.5 text-xs text-slate-600">{c.health}</td>
                        <td className="px-4 py-2.5 text-xs text-slate-500">{(c.ports || []).slice(0, 3).join(", ")}</td>
                        <td className="px-4 py-2.5 text-right space-x-1">
                          <button
                            onClick={async () => {
                              const res = await api(`/api/containers/${c.name}/logs`);
                              setLogModal({ title: `Logs — ${c.name}`, text: res.logs });
                            }}
                            className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium"
                          >Logs</button>
                          {c.name !== "aws-dummy-system-console" && (
                            <>
                              <button onClick={async () => { await api(`/api/containers/${c.name}/restart`, { method: "POST" }); notify(`Restarted ${c.name}`); refreshTab("overview"); }} className="px-2 py-1 rounded bg-amber-50 border border-amber-300 text-amber-800 text-xs font-medium">Restart</button>
                              <button onClick={async () => { await api(`/api/containers/${c.name}/${c.status === "running" ? "stop" : "start"}`, { method: "POST" }); notify(`Toggled ${c.name}`); refreshTab("overview"); }} className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-medium">{c.status === "running" ? "Stop" : "Start"}</button>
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

          {tab === "ec2" && (
            <div className="space-y-6">
              <div className="flex justify-end">
                <button onClick={() => setShowEc2Modal(true)} className="px-4 py-2 rounded bg-[#ec7211] hover:bg-[#eb5f07] text-white font-bold text-sm">Launch instances</button>
              </div>
              <div className="rounded-lg bg-white border border-slate-300 shadow-sm overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5">Instance ID</th>
                      <th className="px-4 py-2.5">Name</th>
                      <th className="px-4 py-2.5">Instance type</th>
                      <th className="px-4 py-2.5">Instance state</th>
                      <th className="px-4 py-2.5">SSH Port</th>
                      <th className="px-4 py-2.5 text-right">Instance actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {ec2Instances.map((i) => (
                      <tr key={i.instance_id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono text-xs font-semibold text-[#0972d3]">{i.instance_id}</td>
                        <td className="px-4 py-2.5">{i.name || "-"}</td>
                        <td className="px-4 py-2.5 text-xs">{i.instance_type} ({i.vcpus} vCPU / {i.memory_mb}MB)</td>
                        <td className="px-4 py-2.5"><StatusBadge status={i.state} /></td>
                        <td className="px-4 py-2.5 font-mono text-xs">{i.ssh_port || "-"}</td>
                        <td className="px-4 py-2.5 text-right space-x-1">
                          {i.state === "running" && (
                            <button onClick={() => setTermInstance(i.instance_id)} className="px-2 py-1 rounded bg-emerald-50 border border-emerald-300 text-emerald-700 text-xs font-semibold inline-flex items-center gap-1">
                              <Terminal className="w-3 h-3" /> Connect
                            </button>
                          )}
                          {i.state !== "terminated" && (
                            <button onClick={async () => { await api(`/api/ec2/instances/${i.instance_id}/create-image`, { method: "POST", body: JSON.stringify({ name: `ami-${i.instance_id}` }) }); notify("AMI Snapshot created"); refreshTab("ec2"); }} className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-medium">Create AMI</button>
                          )}
                          {i.state === "running" && <button onClick={async () => { await api(`/api/ec2/instances/${i.instance_id}/stop`, { method: "POST" }); refreshTab("ec2"); }} className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-medium">Stop</button>}
                          {i.state === "stopped" && <button onClick={async () => { await api(`/api/ec2/instances/${i.instance_id}/start`, { method: "POST" }); refreshTab("ec2"); }} className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-medium">Start</button>}
                          {i.state !== "terminated" && <button onClick={async () => { await api(`/api/ec2/instances/${i.instance_id}`, { method: "DELETE" }); refreshTab("ec2"); }} className="px-2 py-1 rounded bg-rose-50 border border-rose-300 text-rose-700 text-xs font-medium">Terminate</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="p-4 rounded-lg bg-white border border-slate-300 shadow-sm">
                <h3 className="text-sm font-bold mb-2">AMIs ({ec2Amis.length})</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                  {ec2Amis.map((a) => (
                    <div key={a.ami_id} className="p-2 rounded bg-slate-50 border border-slate-200 font-mono text-slate-700">{a.ami_id} — {a.name} ({a.docker_image})</div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === "batch" && (
            <div className="space-y-6">
              <div className="flex justify-end gap-2">
                <button onClick={() => setShowDefModal(true)} className="px-4 py-2 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-sm">Create job definition</button>
                <button onClick={() => setShowBatchModal(true)} className="px-4 py-2 rounded bg-[#ec7211] hover:bg-[#eb5f07] text-white font-bold text-sm">Submit new job</button>
              </div>

              <div className="p-4 rounded-lg bg-white border border-slate-300 shadow-sm">
                <h3 className="text-sm font-bold mb-2">Job Definitions ({batchDefs.length})</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                  {batchDefs.map((d) => (
                    <div key={d.name} className="p-2 rounded bg-slate-50 border border-slate-200 font-mono text-slate-700">{d.name} — {d.image} ({d.default_gpus} GPU / {d.min_vram_mb} MB)</div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg bg-white border border-slate-300 shadow-sm overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5">Job ID</th>
                      <th className="px-4 py-2.5">Job name</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">GPU / VRAM</th>
                      <th className="px-4 py-2.5">Status reason</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {batchJobs.map((j) => (
                      <tr key={j.job_id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono text-xs font-semibold text-[#0972d3]">{j.job_id}</td>
                        <td className="px-4 py-2.5">{j.job_name}</td>
                        <td className="px-4 py-2.5"><StatusBadge status={j.status} /></td>
                        <td className="px-4 py-2.5 text-xs">GPU {j.assigned_gpu_id ?? "-"} / {j.required_vram_mb} MB</td>
                        <td className="px-4 py-2.5 text-xs text-slate-600">{j.status_reason}</td>
                        <td className="px-4 py-2.5 text-right space-x-1">
                          {j.log_s3_uri && (
                            <button onClick={async () => { const r = await api(`/api/batch/jobs/${j.job_id}/logs`); setLogModal({ title: `Batch Logs — ${j.job_id}`, text: r.logs }); }} className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-medium">View logs</button>
                          )}
                          {(j.status === "RUNNABLE" || j.status === "RUNNING") && (
                            <button onClick={async () => { await api(`/api/batch/jobs/${j.job_id}/cancel`, { method: "POST" }); refreshTab("batch"); }} className="px-2 py-1 rounded bg-rose-50 border border-rose-300 text-rose-700 text-xs font-medium">Cancel</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === "aws" && <AwsExtendedTab notify={notify} initialSub={subTarget.aws} />}
          {tab === "data" && <DataCacheTab notify={notify} />}
          {tab === "extended" && <ExtendedCloudTab notify={notify} initialSub={subTarget.extended} />}

          {tab === "audit" && (
            <div className="rounded-lg bg-white border border-slate-300 shadow-sm overflow-hidden">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Event Time</th>
                    <th className="px-4 py-2.5">User / Source IP</th>
                    <th className="px-4 py-2.5">Event Name</th>
                    <th className="px-4 py-2.5">Resource</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {auditLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono text-slate-500">{l.created_at}</td>
                      <td className="px-4 py-2">{l.username} ({l.client_ip})</td>
                      <td className="px-4 py-2 font-mono font-semibold text-[#0972d3]">{l.action}</td>
                      <td className="px-4 py-2 font-mono text-slate-700">{l.target}</td>
                      <td className="px-4 py-2"><StatusBadge status={l.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </main>

        {/* Right Service Sub-Menu & Inspector Panel */}
        {showRightPanel && (
          <aside className="hidden xl:flex w-72 border-l border-slate-300 bg-white flex-col shrink-0">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Info className="w-4 h-4 text-[#0972d3]" />
                <span>{ctx.title} — Details</span>
              </div>
              <button onClick={() => setShowRightPanel(false)} className="text-slate-400 hover:text-slate-700"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-5 overflow-y-auto flex-1 text-xs">
              <div>
                <div className="font-bold text-slate-700 uppercase tracking-wider text-[11px] mb-2">Service Sub-Menu</div>
                <div className="space-y-1">
                  {ctx.items.map((item) => {
                    const active = item.sub && subTarget[tab] === item.sub;
                    return (
                      <button
                        key={item.label}
                        onClick={() => handleContextItem(item)}
                        className={`w-full text-left px-2.5 py-1.5 rounded border transition ${
                          active
                            ? "bg-[#e8f3fc] border-[#0972d3] text-[#0972d3] font-bold"
                            : "bg-slate-50 border-slate-200 text-slate-700 hover:border-[#0972d3]"
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="font-bold text-slate-700 uppercase tracking-wider text-[11px] mb-1.5">Endpoint & CLI ({activeHost})</div>
                <div className="p-2 rounded bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-700 mb-2 break-all">{ctx.endpoint.replaceAll("127.0.0.1", activeHost)}</div>
                <pre className="p-2.5 rounded bg-[#0f172a] text-emerald-300 font-mono text-[11px] whitespace-pre-wrap break-all">{ctx.cli.replaceAll("127.0.0.1", activeHost)}</pre>
              </div>

              <div>
                <div className="font-bold text-slate-700 uppercase tracking-wider text-[11px] mb-2">Related Services</div>
                <div className="space-y-1">
                  {ctx.related.map((rel) => (
                    <button
                      key={rel.name}
                      onClick={() => navigateService(rel)}
                      className="block w-full text-left text-[#0972d3] hover:underline font-medium py-0.5"
                    >
                      → {rel.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>

      {logModal && (
        <Modal title={logModal.title} onClose={() => setLogModal(null)} wide>
          <pre className="p-3 rounded bg-[#0f172a] text-slate-100 text-xs font-mono whitespace-pre-wrap max-h-[65vh] overflow-y-auto">{logModal.text || "(empty)"}</pre>
        </Modal>
      )}

      {termInstance && <WebTerminalModal instanceId={termInstance} onClose={() => setTermInstance(null)} />}

      {showConnectModal && connectInfo && (
        <Modal title={`Remote & Tailscale Connect Guide — ${activeHost}`} onClose={() => setShowConnectModal(false)} wide>
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded bg-slate-50 border border-slate-200">
              <div className="font-bold text-slate-800">Active Tailscale / Public Host: <span className="font-mono text-[#0972d3]">{activeHost}</span></div>
              <div className="text-slate-600 mt-0.5">같은 Tailscale 계정의 다른 PC에서 아래 도메인 및 포트로 모든 AWS 더미 서비스에 직접 요청할 수 있습니다.</div>
            </div>
            <div className="max-h-56 overflow-y-auto border border-slate-200 rounded">
              <table className="w-full text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-1.5">Service</th>
                    <th className="px-3 py-1.5">Port</th>
                    <th className="px-3 py-1.5">Endpoint URL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {(connectInfo.endpoints || []).map((ep) => (
                    <tr key={ep.service}>
                      <td className="px-3 py-1.5 font-semibold">{ep.service}</td>
                      <td className="px-3 py-1.5 font-mono">{ep.port}</td>
                      <td className="px-3 py-1.5 font-mono text-[#0972d3]">{ep.url}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <div className="font-bold text-slate-700 mb-1">Client .env (다른 PC / 앱 서버용)</div>
              <pre className="p-3 rounded bg-[#0f172a] text-emerald-300 font-mono text-[11px] overflow-x-auto">{connectInfo.env_template}</pre>
            </div>
            <div>
              <div className="font-bold text-slate-700 mb-1">Python boto3 SDK Snippet</div>
              <pre className="p-3 rounded bg-[#0f172a] text-slate-100 font-mono text-[11px] overflow-x-auto">{connectInfo.boto3_snippet}</pre>
            </div>
          </div>
        </Modal>
      )}

      {showEc2Modal && (
        <Modal title="Launch an instance" onClose={() => setShowEc2Modal(false)}>
          <div className="space-y-3">
            <input className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm" placeholder="Instance Name" value={ec2Form.name} onChange={(e) => setEc2Form({ ...ec2Form, name: e.target.value })} />
            <select className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm" value={ec2Form.instance_type} onChange={(e) => setEc2Form({ ...ec2Form, instance_type: e.target.value })}>
              {Object.keys(ec2Types).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <select className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm" value={ec2Form.ami_id} onChange={(e) => setEc2Form({ ...ec2Form, ami_id: e.target.value })}>
              {ec2Amis.map((a) => <option key={a.ami_id} value={a.ami_id}>{a.ami_id} ({a.name})</option>)}
            </select>
            <textarea className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-xs font-mono" rows={3} placeholder="UserData script (optional)" value={ec2Form.user_data} onChange={(e) => setEc2Form({ ...ec2Form, user_data: e.target.value })} />
            <button onClick={async () => { await api("/api/ec2/instances", { method: "POST", body: JSON.stringify(ec2Form) }); setShowEc2Modal(false); refreshTab("ec2"); notify("EC2 instance launched"); }} className="w-full py-2 rounded bg-[#ec7211] hover:bg-[#eb5f07] text-white font-bold text-sm">Launch instance</button>
          </div>
        </Modal>
      )}

      {showDefModal && (
        <Modal title="Create job definition" onClose={() => setShowDefModal(false)}>
          <div className="space-y-3">
            <input className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm" placeholder="Definition Name" value={defForm.name} onChange={(e) => setDefForm({ ...defForm, name: e.target.value })} />
            <input className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm" placeholder="Image" value={defForm.image} onChange={(e) => setDefForm({ ...defForm, image: e.target.value })} />
            <input className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm font-mono" placeholder="Default Command" value={defForm.default_command} onChange={(e) => setDefForm({ ...defForm, default_command: e.target.value })} />
            <button
              onClick={async () => {
                await api("/api/batch/job-definitions", {
                  method: "POST",
                  body: JSON.stringify({ ...defForm, default_command: defForm.default_command.split(" ").filter(Boolean) }),
                });
                setShowDefModal(false);
                refreshTab("batch");
                notify("Job Definition registered");
              }}
              className="w-full py-2 rounded bg-[#ec7211] hover:bg-[#eb5f07] text-white font-bold text-sm"
            >Create job definition</button>
          </div>
        </Modal>
      )}

      {showBatchModal && (
        <Modal title="Submit GPU Batch job" onClose={() => setShowBatchModal(false)}>
          <div className="space-y-3">
            <input className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm" placeholder="Job Name" value={batchForm.job_name} onChange={(e) => setBatchForm({ ...batchForm, job_name: e.target.value })} />
            <input className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm" placeholder="Docker Image" value={batchForm.image} onChange={(e) => setBatchForm({ ...batchForm, image: e.target.value })} />
            <input className="w-full px-3 py-2 rounded border border-slate-300 bg-white text-sm font-mono" placeholder="Command" value={batchForm.command} onChange={(e) => setBatchForm({ ...batchForm, command: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" className="px-3 py-2 rounded border border-slate-300 bg-white text-sm" placeholder="GPUs" value={batchForm.gpus} onChange={(e) => setBatchForm({ ...batchForm, gpus: Number(e.target.value) })} />
              <input type="number" className="px-3 py-2 rounded border border-slate-300 bg-white text-sm" placeholder="Required VRAM (MB)" value={batchForm.required_vram_mb} onChange={(e) => setBatchForm({ ...batchForm, required_vram_mb: Number(e.target.value) })} />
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
              className="w-full py-2 rounded bg-[#ec7211] hover:bg-[#eb5f07] text-white font-bold text-sm"
            >Submit job</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
