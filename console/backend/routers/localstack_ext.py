import base64
import io
import json
import os
import zipfile
from typing import Any, Dict, Optional

import boto3
import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from security import get_client_ip, require_auth, write_audit_log

router = APIRouter(prefix="/api/aws", tags=["localstack-extended"])

AWS_ENDPOINT_URL = os.environ.get("AWS_ENDPOINT_URL", "http://localstack:4566")
AWS_REGION = os.environ.get("AWS_DEFAULT_REGION", "ap-northeast-2")


def aws_client(service: str):
    return boto3.client(
        service,
        endpoint_url=AWS_ENDPOINT_URL,
        aws_access_key_id=os.environ.get("AWS_ACCESS_KEY_ID", "test"),
        aws_secret_access_key=os.environ.get("AWS_SECRET_ACCESS_KEY", "test"),
        region_name=AWS_REGION,
    )


class SnsTopicCreate(BaseModel):
    name: str


class SnsPublishRequest(BaseModel):
    topic_arn: str
    message: str
    subject: str = "Console Notification"


class EventPutRequest(BaseModel):
    source: str = "aws-dummy.console"
    detail_type: str = "ConsoleTestEvent"
    detail: str = '{"hello":"eventbridge"}'
    event_bus_name: str = "default"


class LambdaCreateRequest(BaseModel):
    function_name: str
    code: str = "def handler(event, context):\n    return {'statusCode': 200, 'echo': event}\n"
    handler: str = "lambda_function.handler"
    runtime: str = "python3.12"


class LambdaInvokeRequest(BaseModel):
    function_name: str
    payload: str = '{"hello":"lambda"}'


class StepFnStartRequest(BaseModel):
    state_machine_arn: str
    input_json: str = '{"step":"test"}'


class KmsKeyCreate(BaseModel):
    description: str = "Console KMS Key"


class KmsEncryptRequest(BaseModel):
    key_id: str
    plaintext: str


class KmsDecryptRequest(BaseModel):
    ciphertext_b64: str


class MetricPutRequest(BaseModel):
    namespace: str = "BioCoscientist/Console"
    metric_name: str = "TestMetric"
    value: float = 1.0


class KinesisCreateRequest(BaseModel):
    stream_name: str
    shard_count: int = 1


class KinesisPutRequest(BaseModel):
    stream_name: str
    partition_key: str = "pk-1"
    data: str = '{"event":"stream-test"}'


class SesSendRequest(BaseModel):
    source: str = "noreply@bio-coscientist.local"
    to_address: str = "researcher@bio-coscientist.local"
    subject: str = "LocalStack SES Test"
    body: str = "Hello from Local AWS Dummy Console"


@router.get("/localstack/health")
async def localstack_health(session: dict = Depends(require_auth)):
    async with httpx.AsyncClient(timeout=10.0) as client:
        r = await client.get(f"{AWS_ENDPOINT_URL}/_localstack/health")
        return r.json()


# --- SNS ---
@router.get("/sns/topics")
def sns_list(session: dict = Depends(require_auth)):
    topics = aws_client("sns").list_topics().get("Topics", [])
    return {"topics": [t["TopicArn"] for t in topics]}


@router.post("/sns/topics")
def sns_create(req: SnsTopicCreate, request: Request, session: dict = Depends(require_auth)):
    res = aws_client("sns").create_topic(Name=req.name)
    write_audit_log(session["user"], get_client_ip(request), "SNS_CREATE_TOPIC", req.name, "SUCCESS")
    return {"topic_arn": res["TopicArn"]}


@router.post("/sns/publish")
def sns_publish(req: SnsPublishRequest, request: Request, session: dict = Depends(require_auth)):
    res = aws_client("sns").publish(TopicArn=req.topic_arn, Message=req.message, Subject=req.subject)
    write_audit_log(session["user"], get_client_ip(request), "SNS_PUBLISH", req.topic_arn, "SUCCESS")
    return {"message_id": res["MessageId"]}


# --- EventBridge ---
@router.get("/events/rules")
def events_list(session: dict = Depends(require_auth)):
    eb = aws_client("events")
    buses = eb.list_event_buses().get("EventBuses", [])
    rules = eb.list_rules().get("Rules", [])
    return {"buses": buses, "rules": rules}


@router.post("/events/put")
def events_put(req: EventPutRequest, request: Request, session: dict = Depends(require_auth)):
    res = aws_client("events").put_events(
        Entries=[{
            "Source": req.source,
            "DetailType": req.detail_type,
            "Detail": req.detail,
            "EventBusName": req.event_bus_name,
        }]
    )
    write_audit_log(session["user"], get_client_ip(request), "EVENTBRIDGE_PUT", req.detail_type, "SUCCESS")
    return {"entries": res.get("Entries", [])}


# --- Lambda ---
@router.get("/lambda/functions")
def lambda_list(session: dict = Depends(require_auth)):
    fns = aws_client("lambda").list_functions().get("Functions", [])
    return {
        "functions": [
            {"name": f["FunctionName"], "runtime": f.get("Runtime", ""), "handler": f.get("Handler", "")}
            for f in fns
        ]
    }


@router.post("/lambda/functions")
def lambda_create(req: LambdaCreateRequest, request: Request, session: dict = Depends(require_auth)):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("lambda_function.py", req.code)
    zip_bytes = buf.getvalue()
    lam = aws_client("lambda")
    try:
        res = lam.create_function(
            FunctionName=req.function_name,
            Runtime=req.runtime,
            Role="arn:aws:iam::000000000000:role/lambda-role",
            Handler=req.handler,
            Code={"ZipFile": zip_bytes},
        )
    except lam.exceptions.ResourceConflictException:
        res = lam.update_function_code(FunctionName=req.function_name, ZipFile=zip_bytes)
    write_audit_log(session["user"], get_client_ip(request), "LAMBDA_DEPLOY", req.function_name, "SUCCESS")
    return {"function_arn": res.get("FunctionArn"), "function_name": req.function_name}


@router.post("/lambda/invoke")
def lambda_invoke(req: LambdaInvokeRequest, request: Request, session: dict = Depends(require_auth)):
    res = aws_client("lambda").invoke(
        FunctionName=req.function_name,
        Payload=req.payload.encode("utf-8"),
    )
    body = res["Payload"].read().decode("utf-8", errors="replace")
    write_audit_log(session["user"], get_client_ip(request), "LAMBDA_INVOKE", req.function_name, "SUCCESS")
    return {"status_code": res.get("StatusCode"), "payload": body}


# --- Step Functions ---
@router.get("/stepfunctions/machines")
def sfn_list(session: dict = Depends(require_auth)):
    machines = aws_client("stepfunctions").list_state_machines().get("stateMachines", [])
    return {"state_machines": machines}


@router.post("/stepfunctions/start")
def sfn_start(req: StepFnStartRequest, request: Request, session: dict = Depends(require_auth)):
    res = aws_client("stepfunctions").start_execution(stateMachineArn=req.state_machine_arn, input=req.input_json)
    write_audit_log(session["user"], get_client_ip(request), "SFN_START", req.state_machine_arn, "SUCCESS")
    return {"execution_arn": res["executionArn"]}


# --- KMS ---
@router.get("/kms/keys")
def kms_list(session: dict = Depends(require_auth)):
    kms = aws_client("kms")
    keys = []
    for k in kms.list_keys(Limit=50).get("Keys", []):
        meta = kms.describe_key(KeyId=k["KeyId"]).get("KeyMetadata", {})
        keys.append({"key_id": k["KeyId"], "state": meta.get("KeyState"), "description": meta.get("Description", "")})
    return {"keys": keys}


@router.post("/kms/keys")
def kms_create(req: KmsKeyCreate, request: Request, session: dict = Depends(require_auth)):
    res = aws_client("kms").create_key(Description=req.description)
    kid = res["KeyMetadata"]["KeyId"]
    write_audit_log(session["user"], get_client_ip(request), "KMS_CREATE_KEY", kid, "SUCCESS")
    return {"key_id": kid}


@router.post("/kms/encrypt")
def kms_encrypt(req: KmsEncryptRequest, request: Request, session: dict = Depends(require_auth)):
    res = aws_client("kms").encrypt(KeyId=req.key_id, Plaintext=req.plaintext.encode("utf-8"))
    b64 = base64.b64encode(res["CiphertextBlob"]).decode("ascii")
    write_audit_log(session["user"], get_client_ip(request), "KMS_ENCRYPT", req.key_id, "SUCCESS")
    return {"ciphertext_b64": b64}


@router.post("/kms/decrypt")
def kms_decrypt(req: KmsDecryptRequest, request: Request, session: dict = Depends(require_auth)):
    blob = base64.b64decode(req.ciphertext_b64.encode("ascii"))
    res = aws_client("kms").decrypt(CiphertextBlob=blob)
    plain = res["Plaintext"].decode("utf-8", errors="replace")
    write_audit_log(session["user"], get_client_ip(request), "KMS_DECRYPT", res.get("KeyId", ""), "SUCCESS")
    return {"plaintext": plain}


# --- CloudWatch Logs & Metrics ---
@router.get("/logs/groups")
def cw_log_groups(session: dict = Depends(require_auth)):
    groups = aws_client("logs").describe_log_groups(limit=50).get("logGroups", [])
    return {"log_groups": [g["logGroupName"] for g in groups]}


@router.get("/logs/events")
def cw_log_events(group: str, session: dict = Depends(require_auth)):
    events = aws_client("logs").filter_log_events(logGroupName=group, limit=50).get("events", [])
    return {"events": events}


@router.get("/cloudwatch/metrics")
def cw_metrics(session: dict = Depends(require_auth)):
    metrics = aws_client("cloudwatch").list_metrics().get("Metrics", [])
    return {"metrics": metrics[:100]}


@router.post("/cloudwatch/metrics")
def cw_put_metric(req: MetricPutRequest, request: Request, session: dict = Depends(require_auth)):
    aws_client("cloudwatch").put_metric_data(
        Namespace=req.namespace,
        MetricData=[{"MetricName": req.metric_name, "Value": req.value, "Unit": "Count"}],
    )
    write_audit_log(session["user"], get_client_ip(request), "CW_PUT_METRIC", f"{req.namespace}/{req.metric_name}", "SUCCESS")
    return {"status": "published"}


# --- Kinesis & Firehose ---
@router.get("/kinesis/streams")
def kinesis_list(session: dict = Depends(require_auth)):
    streams = aws_client("kinesis").list_streams().get("StreamNames", [])
    return {"streams": streams}


@router.post("/kinesis/streams")
def kinesis_create(req: KinesisCreateRequest, request: Request, session: dict = Depends(require_auth)):
    aws_client("kinesis").create_stream(StreamName=req.stream_name, ShardCount=req.shard_count)
    write_audit_log(session["user"], get_client_ip(request), "KINESIS_CREATE", req.stream_name, "SUCCESS")
    return {"status": "created", "stream_name": req.stream_name}


@router.post("/kinesis/put")
def kinesis_put(req: KinesisPutRequest, request: Request, session: dict = Depends(require_auth)):
    res = aws_client("kinesis").put_record(
        StreamName=req.stream_name,
        Data=req.data.encode("utf-8"),
        PartitionKey=req.partition_key,
    )
    write_audit_log(session["user"], get_client_ip(request), "KINESIS_PUT", req.stream_name, "SUCCESS")
    return {"sequence_number": res["SequenceNumber"], "shard_id": res["ShardId"]}


@router.get("/firehose/streams")
def firehose_list(session: dict = Depends(require_auth)):
    streams = aws_client("firehose").list_delivery_streams().get("DeliveryStreamNames", [])
    return {"streams": streams}


# --- IAM / STS / API Gateway / CloudFormation / SES ---
@router.get("/iam/summary")
def iam_summary(session: dict = Depends(require_auth)):
    iam = aws_client("iam")
    sts = aws_client("sts").get_caller_identity()
    users = [u["UserName"] for u in iam.list_users().get("Users", [])]
    roles = [r["RoleName"] for r in iam.list_roles().get("Roles", [])]
    return {"caller_identity": sts, "users": users, "roles": roles}


@router.get("/apigateway/apis")
def apigw_list(session: dict = Depends(require_auth)):
    apis = aws_client("apigateway").get_rest_apis().get("items", [])
    return {"apis": apis}


@router.get("/cloudformation/stacks")
def cfn_list(session: dict = Depends(require_auth)):
    stacks = aws_client("cloudformation").list_stacks().get("StackSummaries", [])
    return {"stacks": stacks}


@router.get("/ses/identities")
def ses_list(session: dict = Depends(require_auth)):
    ids = aws_client("ses").list_identities().get("Identities", [])
    return {"identities": ids}


@router.post("/ses/send")
def ses_send(req: SesSendRequest, request: Request, session: dict = Depends(require_auth)):
    ses = aws_client("ses")
    ses.verify_email_identity(EmailAddress=req.source)
    res = ses.send_email(
        Source=req.source,
        Destination={"ToAddresses": [req.to_address]},
        Message={
            "Subject": {"Data": req.subject},
            "Body": {"Text": {"Data": req.body}},
        },
    )
    write_audit_log(session["user"], get_client_ip(request), "SES_SEND", req.to_address, "SUCCESS")
    return {"message_id": res["MessageId"]}
