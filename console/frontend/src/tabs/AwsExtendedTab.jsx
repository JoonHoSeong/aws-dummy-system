import React, { useEffect, useState } from "react";
import { api } from "../api";

const SUB_TABS = [
  { id: "s3", label: "S3 (MinIO)" },
  { id: "sqs", label: "SQS" },
  { id: "sns", label: "SNS" },
  { id: "lambda", label: "Lambda" },
  { id: "events", label: "EventBridge / StepFn" },
  { id: "kms", label: "KMS" },
  { id: "cw", label: "CloudWatch" },
  { id: "kinesis", label: "Kinesis / Firehose" },
  { id: "ssm", label: "SSM & Secrets" },
  { id: "dynamodb", label: "DynamoDB" },
  { id: "iam", label: "IAM / APIGW / CFN / SES" },
  { id: "health", label: "LocalStack (21)" },
];

export default function AwsExtendedTab({ notify, initialSub }) {
  const [sub, setSub] = useState(initialSub || "s3");
  useEffect(() => {
    if (initialSub) setSub(initialSub);
  }, [initialSub]);

  const [buckets, setBuckets] = useState([]);
  const [selectedBucket, setSelectedBucket] = useState("");
  const [s3Objects, setS3Objects] = useState([]);
  const [s3Upload, setS3Upload] = useState({ key: "test.txt", content: "hello from console" });

  const [queues, setQueues] = useState([]);
  const [selectedQueue, setSelectedQueue] = useState("");
  const [sqsMsg, setSqsMsg] = useState('{"hello":"sqs"}');
  const [sqsReceived, setSqsReceived] = useState([]);

  const [topics, setTopics] = useState([]);
  const [topicName, setTopicName] = useState("console-topic");
  const [pubForm, setPubForm] = useState({ topic_arn: "", message: "hello sns" });

  const [fns, setFns] = useState([]);
  const [fnForm, setFnForm] = useState({
    function_name: "console-echo",
    code: "def handler(event, context):\n    return {'statusCode': 200, 'echo': event}\n",
  });
  const [invokeRes, setInvokeRes] = useState("");

  const [ebRules, setEbRules] = useState({ buses: [], rules: [] });
  const [ebDetail, setEbDetail] = useState('{"action":"test"}');
  const [sfnMachines, setSfnMachines] = useState([]);

  const [kmsKeys, setKmsKeys] = useState([]);
  const [kmsPlain, setKmsPlain] = useState("sensitive-bio-payload");
  const [kmsCipher, setKmsCipher] = useState("");
  const [kmsDecrypted, setKmsDecrypted] = useState("");

  const [cwGroups, setCwGroups] = useState([]);
  const [cwMetrics, setCwMetrics] = useState([]);
  const [metricForm, setMetricForm] = useState({ namespace: "BioCoscientist/Console", metric_name: "TestCount", value: 1 });

  const [kinesisStreams, setKinesisStreams] = useState([]);
  const [firehoseStreams, setFirehoseStreams] = useState([]);
  const [kStreamName, setKStreamName] = useState("bio-stream");
  const [kData, setKData] = useState('{"event":"ping"}');

  const [ssmParams, setSsmParams] = useState([]);
  const [ssmForm, setSsmForm] = useState({ name: "/bio/console/sample", value: "ok" });
  const [secrets, setSecrets] = useState([]);
  const [secretForm, setSecretForm] = useState({ name: "bio/console/secret", secret_string: '{"key":"val"}' });

  const [dynamoTables, setDynamoTables] = useState([]);
  const [selectedTable, setSelectedTable] = useState("");
  const [dynamoItems, setDynamoItems] = useState([]);
  const [dynamoItemJson, setDynamoItemJson] = useState('{"pk":"item-1","note":"from-console"}');

  const [iamInfo, setIamInfo] = useState({});
  const [apigwApis, setApigwApis] = useState([]);
  const [cfnStacks, setCfnStacks] = useState([]);
  const [sesForm, setSesForm] = useState({ source: "noreply@bio-coscientist.local", to_address: "user@bio-coscientist.local", subject: "SES Test", body: "Hello from LocalStack SES" });

  const [lsHealth, setLsHealth] = useState({});

  const loadSub = async () => {
    try {
      if (sub === "s3") {
        const b = await api("/api/aws/s3/buckets");
        setBuckets(b.buckets || []);
        const target = selectedBucket || b.buckets?.[0] || "";
        if (target) {
          setSelectedBucket(target);
          setS3Objects((await api(`/api/aws/s3/objects?bucket=${encodeURIComponent(target)}`)).objects || []);
        }
      } else if (sub === "sqs") {
        const q = await api("/api/aws/sqs/queues");
        setQueues(q.queues || []);
        if (!selectedQueue && q.queues?.length) setSelectedQueue(q.queues[0]);
      } else if (sub === "sns") {
        const r = await api("/api/aws/sns/topics");
        setTopics(r.topics || []);
        if (!pubForm.topic_arn && r.topics?.length) setPubForm({ ...pubForm, topic_arn: r.topics[0] });
      } else if (sub === "lambda") {
        setFns((await api("/api/aws/lambda/functions")).functions || []);
      } else if (sub === "events") {
        setEbRules(await api("/api/aws/events/rules"));
        setSfnMachines((await api("/api/aws/stepfunctions/machines")).state_machines || []);
      } else if (sub === "kms") {
        setKmsKeys((await api("/api/aws/kms/keys")).keys || []);
      } else if (sub === "cw") {
        setCwGroups((await api("/api/aws/logs/groups")).log_groups || []);
        setCwMetrics((await api("/api/aws/cloudwatch/metrics")).metrics || []);
      } else if (sub === "kinesis") {
        setKinesisStreams((await api("/api/aws/kinesis/streams")).streams || []);
        setFirehoseStreams((await api("/api/aws/firehose/streams")).streams || []);
      } else if (sub === "ssm") {
        setSsmParams((await api("/api/aws/ssm/parameters")).parameters || []);
        setSecrets((await api("/api/aws/secrets")).secrets || []);
      } else if (sub === "dynamodb") {
        const d = await api("/api/aws/dynamodb/tables");
        setDynamoTables(d.tables || []);
        const t = selectedTable || d.tables?.[0] || "";
        if (t) {
          setSelectedTable(t);
          setDynamoItems((await api(`/api/aws/dynamodb/items?table=${encodeURIComponent(t)}`)).items || []);
        }
      } else if (sub === "iam") {
        setIamInfo(await api("/api/aws/iam/summary"));
        setApigwApis((await api("/api/aws/apigateway/apis")).apis || []);
        setCfnStacks((await api("/api/aws/cloudformation/stacks")).stacks || []);
      } else if (sub === "health") {
        setLsHealth((await api("/api/aws/localstack/health")).services || {});
      }
    } catch (e) {
      notify(`AWS Error: ${e.message}`);
    }
  };

  useEffect(() => {
    loadSub();
  }, [sub]);

  const inputCls = "px-3 py-1.5 rounded border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:border-[#0972d3]";
  const cardCls = "p-4 rounded-lg bg-white border border-slate-300 shadow-sm space-y-3";
  const ctaCls = "px-3 py-1.5 rounded bg-[#ec7211] hover:bg-[#eb5f07] text-white text-xs font-bold";
  const secCls = "px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 border-b border-slate-300 pb-2">
        {SUB_TABS.map((t) => (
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

      {sub === "s3" && (
        <div className={cardCls}>
          <div className="flex flex-wrap gap-2">
            <select className={inputCls} value={selectedBucket} onChange={async (e) => { setSelectedBucket(e.target.value); setS3Objects((await api(`/api/aws/s3/objects?bucket=${encodeURIComponent(e.target.value)}`)).objects || []); }}>
              {buckets.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
            <input className={inputCls} value={s3Upload.key} onChange={(e) => setS3Upload({ ...s3Upload, key: e.target.value })} />
            <input className={`flex-1 ${inputCls}`} value={s3Upload.content} onChange={(e) => setS3Upload({ ...s3Upload, content: e.target.value })} />
            <button onClick={async () => { await api("/api/aws/s3/objects", { method: "POST", body: JSON.stringify({ bucket: selectedBucket, ...s3Upload }) }); notify("Uploaded S3 object"); loadSub(); }} className={ctaCls}>Upload Object</button>
          </div>
          <div className="divide-y divide-slate-200 text-xs">
            {s3Objects.map((o) => (
              <div key={o.key} className="py-2 flex justify-between">
                <span className="font-mono text-[#0972d3]">{o.key} ({o.size} B)</span>
                <button onClick={async () => { await api(`/api/aws/s3/objects?bucket=${encodeURIComponent(selectedBucket)}&key=${encodeURIComponent(o.key)}`, { method: "DELETE" }); loadSub(); }} className="text-rose-600 hover:underline font-medium">Delete</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {sub === "sqs" && (
        <div className={cardCls}>
          <select className={`w-full ${inputCls}`} value={selectedQueue} onChange={(e) => setSelectedQueue(e.target.value)}>
            {queues.map((q) => <option key={q} value={q}>{q}</option>)}
          </select>
          <div className="flex gap-2">
            <input className={`flex-1 font-mono ${inputCls}`} value={sqsMsg} onChange={(e) => setSqsMsg(e.target.value)} />
            <button onClick={async () => { await api("/api/aws/sqs/send", { method: "POST", body: JSON.stringify({ queue_url: selectedQueue, message_body: sqsMsg }) }); notify("Sent SQS message"); }} className={ctaCls}>Send Message</button>
            <button onClick={async () => { const r = await api("/api/aws/sqs/receive", { method: "POST", body: JSON.stringify({ queue_url: selectedQueue }) }); setSqsReceived(r.messages || []); }} className={secCls}>Poll Messages</button>
          </div>
          {sqsReceived.length > 0 && <pre className="p-3 rounded bg-[#0f172a] text-slate-100 text-xs overflow-x-auto">{JSON.stringify(sqsReceived, null, 2)}</pre>}
        </div>
      )}

      {sub === "sns" && (
        <div className={cardCls}>
          <div className="flex gap-2">
            <input className={inputCls} value={topicName} onChange={(e) => setTopicName(e.target.value)} />
            <button onClick={async () => { await api("/api/aws/sns/topics", { method: "POST", body: JSON.stringify({ name: topicName }) }); notify("Created SNS Topic"); loadSub(); }} className={ctaCls}>Create Topic</button>
          </div>
          <div className="flex gap-2">
            <select className={inputCls} value={pubForm.topic_arn} onChange={(e) => setPubForm({ ...pubForm, topic_arn: e.target.value })}>
              {topics.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <input className={`flex-1 ${inputCls}`} value={pubForm.message} onChange={(e) => setPubForm({ ...pubForm, message: e.target.value })} />
            <button onClick={async () => { await api("/api/aws/sns/publish", { method: "POST", body: JSON.stringify(pubForm) }); notify("Published SNS message"); }} className={ctaCls}>Publish</button>
          </div>
        </div>
      )}

      {sub === "lambda" && (
        <div className={cardCls}>
          <div className="flex gap-2">
            <input className={inputCls} value={fnForm.function_name} onChange={(e) => setFnForm({ ...fnForm, function_name: e.target.value })} />
            <button onClick={async () => { await api("/api/aws/lambda/functions", { method: "POST", body: JSON.stringify(fnForm) }); notify("Deployed Lambda"); loadSub(); }} className={ctaCls}>Deploy Python Lambda</button>
          </div>
          <textarea className="w-full px-3 py-2 rounded bg-[#0f172a] text-slate-100 border border-slate-700 text-xs font-mono" rows={4} value={fnForm.code} onChange={(e) => setFnForm({ ...fnForm, code: e.target.value })} />
          <div className="space-y-1 text-xs">
            {fns.map((f) => (
              <div key={f.name} className="flex justify-between items-center p-2 rounded bg-slate-50 border border-slate-200">
                <span className="font-mono font-semibold text-[#0972d3]">{f.name} ({f.runtime})</span>
                <button onClick={async () => { const r = await api("/api/aws/lambda/invoke", { method: "POST", body: JSON.stringify({ function_name: f.name, payload: '{"ping":"ok"}' }) }); setInvokeRes(JSON.stringify(r, null, 2)); }} className={ctaCls}>Test Invoke</button>
              </div>
            ))}
          </div>
          {invokeRes && <pre className="p-3 rounded bg-[#0f172a] text-emerald-300 text-xs">{invokeRes}</pre>}
        </div>
      )}

      {sub === "events" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className={cardCls}>
            <h4 className="font-bold text-sm">EventBridge PutEvent</h4>
            <div className="flex gap-2">
              <input className={`flex-1 font-mono ${inputCls}`} value={ebDetail} onChange={(e) => setEbDetail(e.target.value)} />
              <button onClick={async () => { await api("/api/aws/events/put", { method: "POST", body: JSON.stringify({ detail: ebDetail }) }); notify("PutEvent sent"); }} className={ctaCls}>Send Event</button>
            </div>
            <pre className="p-3 rounded bg-[#0f172a] text-slate-100 text-xs overflow-x-auto">{JSON.stringify(ebRules, null, 2)}</pre>
          </div>
          <div className={cardCls}>
            <h4 className="font-bold text-sm">Step Functions State Machines</h4>
            <pre className="p-3 rounded bg-[#0f172a] text-slate-100 text-xs overflow-x-auto">{JSON.stringify(sfnMachines, null, 2)}</pre>
          </div>
        </div>
      )}

      {sub === "kms" && (
        <div className={cardCls}>
          <button onClick={async () => { await api("/api/aws/kms/keys", { method: "POST", body: JSON.stringify({ description: "Console Key" }) }); notify("Created KMS Key"); loadSub(); }} className={ctaCls}>+ Create KMS Key</button>
          <div className="flex gap-2">
            <input className={`flex-1 ${inputCls}`} value={kmsPlain} onChange={(e) => setKmsPlain(e.target.value)} />
            {kmsKeys[0] && (
              <button onClick={async () => { const r = await api("/api/aws/kms/encrypt", { method: "POST", body: JSON.stringify({ key_id: kmsKeys[0].key_id, plaintext: kmsPlain }) }); setKmsCipher(r.ciphertext_b64); }} className={ctaCls}>Encrypt</button>
            )}
            {kmsCipher && (
              <button onClick={async () => { const r = await api("/api/aws/kms/decrypt", { method: "POST", body: JSON.stringify({ ciphertext_b64: kmsCipher }) }); setKmsDecrypted(r.plaintext); }} className={secCls}>Decrypt</button>
            )}
          </div>
          {kmsCipher && <div className="text-xs font-mono break-all text-slate-600 bg-slate-50 p-2 rounded border border-slate-200">Ciphertext: {kmsCipher}</div>}
          {kmsDecrypted && <div className="text-xs font-mono text-emerald-700 bg-emerald-50 p-2 rounded border border-emerald-200">Decrypted: {kmsDecrypted}</div>}
          <pre className="p-3 rounded bg-[#0f172a] text-slate-100 text-xs">{JSON.stringify(kmsKeys, null, 2)}</pre>
        </div>
      )}

      {sub === "cw" && (
        <div className={cardCls}>
          <div className="flex flex-wrap gap-2">
            <input className={inputCls} value={metricForm.namespace} onChange={(e) => setMetricForm({ ...metricForm, namespace: e.target.value })} />
            <input className={inputCls} value={metricForm.metric_name} onChange={(e) => setMetricForm({ ...metricForm, metric_name: e.target.value })} />
            <input type="number" className={`w-24 ${inputCls}`} value={metricForm.value} onChange={(e) => setMetricForm({ ...metricForm, value: Number(e.target.value) })} />
            <button onClick={async () => { await api("/api/aws/cloudwatch/metrics", { method: "POST", body: JSON.stringify(metricForm) }); notify("Metric published"); loadSub(); }} className={ctaCls}>PutMetric</button>
          </div>
          <div className="text-xs text-slate-600">Log Groups: {cwGroups.join(", ") || "(none)"}</div>
          <pre className="p-3 rounded bg-[#0f172a] text-slate-100 text-xs max-h-48 overflow-auto">{JSON.stringify(cwMetrics, null, 2)}</pre>
        </div>
      )}

      {sub === "kinesis" && (
        <div className={cardCls}>
          <div className="flex flex-wrap gap-2">
            <input className={inputCls} value={kStreamName} onChange={(e) => setKStreamName(e.target.value)} />
            <button onClick={async () => { await api("/api/aws/kinesis/streams", { method: "POST", body: JSON.stringify({ stream_name: kStreamName, shard_count: 1 }) }); notify("Kinesis stream created"); loadSub(); }} className={secCls}>Create Stream</button>
            <input className={`flex-1 font-mono ${inputCls}`} value={kData} onChange={(e) => setKData(e.target.value)} />
            <button onClick={async () => { await api("/api/aws/kinesis/put", { method: "POST", body: JSON.stringify({ stream_name: kStreamName, data: kData }) }); notify("PutRecord sent"); }} className={ctaCls}>PutRecord</button>
          </div>
          <div className="text-xs text-slate-700">Kinesis Streams: {kinesisStreams.join(", ") || "(none)"} | Firehose: {firehoseStreams.join(", ") || "(none)"}</div>
        </div>
      )}

      {sub === "ssm" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className={cardCls}>
            <h4 className="font-bold text-sm">SSM Parameter Store</h4>
            <div className="flex gap-2">
              <input className={`flex-1 ${inputCls}`} value={ssmForm.name} onChange={(e) => setSsmForm({ ...ssmForm, name: e.target.value })} />
              <input className={`flex-1 ${inputCls}`} value={ssmForm.value} onChange={(e) => setSsmForm({ ...ssmForm, value: e.target.value })} />
              <button onClick={async () => { await api("/api/aws/ssm/parameters", { method: "POST", body: JSON.stringify(ssmForm) }); loadSub(); }} className={ctaCls}>Save</button>
            </div>
            {ssmParams.map((p) => <div key={p.name} className="text-xs font-mono text-slate-700">{p.name} = {p.value}</div>)}
          </div>
          <div className={cardCls}>
            <h4 className="font-bold text-sm">Secrets Manager</h4>
            <div className="flex gap-2">
              <input className={`flex-1 ${inputCls}`} value={secretForm.name} onChange={(e) => setSecretForm({ ...secretForm, name: e.target.value })} />
              <input className={`flex-1 ${inputCls}`} value={secretForm.secret_string} onChange={(e) => setSecretForm({ ...secretForm, secret_string: e.target.value })} />
              <button onClick={async () => { await api("/api/aws/secrets", { method: "POST", body: JSON.stringify(secretForm) }); loadSub(); }} className={ctaCls}>Save</button>
            </div>
            {secrets.map((s) => <div key={s.name} className="text-xs font-mono text-slate-700">{s.name}</div>)}
          </div>
        </div>
      )}

      {sub === "dynamodb" && (
        <div className={cardCls}>
          <select className={inputCls} value={selectedTable} onChange={(e) => setSelectedTable(e.target.value)}>
            {dynamoTables.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <div className="flex gap-2">
            <input className={`flex-1 font-mono ${inputCls}`} value={dynamoItemJson} onChange={(e) => setDynamoItemJson(e.target.value)} />
            <button onClick={async () => { await api("/api/aws/dynamodb/items", { method: "POST", body: JSON.stringify({ table_name: selectedTable, item: JSON.parse(dynamoItemJson) }) }); loadSub(); }} className={ctaCls}>Put Item</button>
          </div>
          <pre className="p-3 rounded bg-[#0f172a] text-slate-100 text-xs overflow-x-auto">{JSON.stringify(dynamoItems, null, 2)}</pre>
        </div>
      )}

      {sub === "iam" && (
        <div className={cardCls}>
          <div className="flex gap-2">
            <input className={inputCls} value={sesForm.to_address} onChange={(e) => setSesForm({ ...sesForm, to_address: e.target.value })} />
            <input className={`flex-1 ${inputCls}`} value={sesForm.subject} onChange={(e) => setSesForm({ ...sesForm, subject: e.target.value })} />
            <button onClick={async () => { await api("/api/aws/ses/send", { method: "POST", body: JSON.stringify(sesForm) }); notify("SES Email Sent"); }} className={ctaCls}>Send SES Email</button>
          </div>
          <pre className="p-3 rounded bg-[#0f172a] text-slate-100 text-xs overflow-x-auto">{JSON.stringify({ iam: iamInfo, apigateway: apigwApis, cloudformation: cfnStacks }, null, 2)}</pre>
        </div>
      )}

      {sub === "health" && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {Object.entries(lsHealth).map(([svc, state]) => (
            <div key={svc} className="p-3 rounded-lg bg-white border border-slate-300 shadow-sm flex justify-between items-center text-xs">
              <span className="font-mono font-semibold text-slate-800">{svc}</span>
              <span className={state === "running" || state === "available" ? "text-emerald-700 font-semibold" : "text-slate-400"}>{state}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
