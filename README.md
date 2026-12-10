# AWS Lambda Event Function + Web Function demo

A small order service built with two kinds of AWS Lambda:

- **Web Function** (Node.js, Express): a normal web server on Lambda that receives orders.
- **Event Function** (Python): runs automatically when an order file lands in S3, calculates the total and sends an email.

Made for the V Cloud AI YouTube video "AWS Lambda is NOT Just Lambda Anymore" (in Telugu).

- Watch the video: https://youtu.be/picckt4vNt4
- Related video, IAM (roles and permissions used in this demo): https://youtu.be/cFA42l3e65U
- Website: https://vishnurachapudi.com

> This is demo code. The Web Function URL is **public by default**, so delete everything when you finish practising. Always check the AWS Lambda docs for current Regions, runtimes and pricing.

## How it works

```
POST /orders  ->  Web Function  ->  S3 (orders/)  ->  Event Function  ->  S3 (processed/) + email via SNS
GET /orders/1001  ->  Web Function reads processed/ and shows the result
```

The two functions never call each other. S3 links them: the Web Function saves a file, and the new file triggers the Event Function. The Event Function writes its result to a different folder (`processed/`), so it never triggers itself in a loop.

Routes of the Web Function: `GET /health`, `POST /orders`, `GET /orders/:id`, `GET /slow` (waits 2 seconds, used to show many requests handled together).

## Before you start

- An AWS account, and AWS CLI v2 with the `aws lambda-web` commands (see "Install the AWS CLI" below).
- Node.js 22 or newer on your machine (the Web Function itself runs on Node.js 24).
- **Region:** Web Functions launched in only five Regions: us-east-1, us-east-2, us-west-2, ap-northeast-1 and eu-west-1 (per the AWS launch post). Use `us-east-1` for everything and check the docs for newer Regions.

```bash
export AWS_REGION=us-east-1
```

Create this folder structure and save each file from the sections below:

```
lambda-event-web-functions-demo/
  orders-api/index.js
  orders-api/package.json
  order-processor/lambda_function.py
  iam/lambda-trust-policy.json
  iam/order-processor-policy.json
  iam/orders-api-policy.json
  sample-order.json
```

Replace these placeholders: `BUCKET` (your S3 bucket name) and `TOPIC_ARN` (your SNS topic ARN).

## Install the AWS CLI

Install AWS CLI v2 from the official AWS instructions (https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html).

**Linux (Ubuntu, x86_64 or ARM), install script:**

```bash
curl -fsSL https://awscli.amazonaws.com/v2/install.sh | bash
```

This installs for the current user. To install for all users, use `curl -fsSL https://awscli.amazonaws.com/v2/install.sh | sudo bash -s -- --system`.

**Linux x86_64, command line installer:**

```bash
curl "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o "awscliv2.zip"
unzip awscliv2.zip
sudo ./aws/install
```

For Linux ARM, use `awscli-exe-linux-aarch64.zip` in the first command.

**macOS:**

```bash
curl -fsSL https://awscli.amazonaws.com/v2/install.sh | bash
```

**Windows (PowerShell):**

```powershell
irm https://awscli.amazonaws.com/v2/install.ps1 | iex
```

**Check the installation** (restart your terminal if the command is not found):

```bash
aws --version
```

**Update to the latest version** (needed for the `aws lambda-web` commands):

```bash
aws update
```

`aws update` works from version 2.36.0 if you installed with the install script or an official installer. On older versions, repeat the install steps. Then check that the Web Functions commands exist:

```bash
aws lambda-web help
```

**Connect the CLI to your account:**

```bash
aws configure
```

Enter an access key for an IAM user or role that can create the resources in this demo, the Region `us-east-1`, and output format `json`. Do not use the root account, and never share or commit your access keys. (See the IAM video above.) Check who you are with `aws sts get-caller-identity`.

## Part 1: Event Function

### 1. S3 bucket (keep Block Public Access on)

```bash
aws s3 mb s3://BUCKET --region us-east-1
```

### 2. SNS topic

Console: SNS, Create topic, type **Standard**, name `orders`, encryption **off**. Create an **Email** subscription with your address and confirm it from your inbox. Copy the topic ARN.

### 3. IAM role `order-processor-role`

Create a role for the Lambda service with this trust policy (`iam/lambda-trust-policy.json`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Principal": { "Service": "lambda.amazonaws.com" }, "Action": "sts:AssumeRole" }
  ]
}
```

Attach the managed policy `AWSLambdaBasicExecutionRole`, and add this inline policy (`iam/order-processor-policy.json`). Replace `BUCKET` and the topic ARN:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::REPLACE_BUCKET/orders/*" },
    { "Effect": "Allow", "Action": "s3:PutObject", "Resource": "arn:aws:s3:::REPLACE_BUCKET/processed/*" },
    { "Effect": "Allow", "Action": "sns:Publish", "Resource": "REPLACE_TOPIC_ARN" }
  ]
}
```

### 4. Lambda function `order-processor`

Console: Lambda, Create function, Author from scratch, name `order-processor`, runtime **Python 3.13**, use the existing role `order-processor-role`. Paste this code (`order-processor/lambda_function.py`) and click Deploy:

```python
import json
import os
import urllib.parse

import boto3

s3 = boto3.client("s3")
sns = boto3.client("sns")
TOPIC_ARN = os.environ["TOPIC_ARN"]  # set in the Lambda console, Configuration, Environment variables


def lambda_handler(event, context):
    processed = 0
    for record in event["Records"]:
        bucket = record["s3"]["bucket"]["name"]
        key = urllib.parse.unquote_plus(record["s3"]["object"]["key"])

        # Safety: only handle files under orders/. Results go to processed/, so there is no loop.
        if not key.startswith("orders/"):
            print(f"Skipping {key}")
            continue

        order = json.loads(s3.get_object(Bucket=bucket, Key=key)["Body"].read())
        total = sum(item["price"] * item["qty"] for item in order["items"])
        result = {
            "orderId": order["orderId"],
            "status": "processed",
            "itemCount": len(order["items"]),
            "total": total,
        }

        out_key = "processed/" + key.split("/", 1)[1]
        s3.put_object(
            Bucket=bucket,
            Key=out_key,
            Body=json.dumps(result),
            ContentType="application/json",
        )

        sns.publish(
            TopicArn=TOPIC_ARN,
            Subject=f"Order {order['orderId']} received",
            Message=f"Order {order['orderId']} has {len(order['items'])} item(s). Total: {total}",
        )
        print(json.dumps({"event": "order_processed", **result}))
        processed += 1

    return {"processed": processed}
```

Then Configuration, Environment variables: add `TOPIC_ARN` with your topic ARN.

### 5. S3 trigger

On the function page, Add trigger: S3, your bucket, event type **All object create events**, prefix `orders/`, suffix `.json`. Accept the recursion warning. It is safe here because the results go to `processed/`.

### 6. Test it

Save this as `sample-order.json`:

```json
{
  "orderId": "1001",
  "items": [
    { "name": "Keyboard", "price": 1500, "qty": 1 },
    { "name": "Mouse", "price": 500, "qty": 2 }
  ]
}
```

```bash
aws s3 cp sample-order.json s3://BUCKET/orders/order-1001.json
```

You should receive an email, and `processed/order-1001.json` appears in the bucket. (To test from the Lambda console instead, use this test event and replace the bucket name.)

```json
{
  "Records": [
    {
      "s3": {
        "bucket": { "name": "REPLACE_WITH_YOUR_BUCKET" },
        "object": { "key": "orders/order-1001.json" }
      }
    }
  ]
}
```

## Part 2: Web Function

### 1. Create the files

`orders-api/package.json`:

```json
{
  "name": "orders-api",
  "version": "1.0.0",
  "type": "module",
  "main": "index.js",
  "engines": { "node": ">=24" },
  "dependencies": {
    "@aws-sdk/client-s3": "^3.0.0",
    "express": "^4.19.2"
  }
}
```

`orders-api/index.js` (change the `BUCKET` line to your bucket name):

```js
import express from 'express';
import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';

// Change this line to your bucket name (or set a BUCKET environment variable)
const BUCKET = process.env.BUCKET || 'REPLACE_WITH_YOUR_BUCKET';

// Lambda sets this variable. The fallback is only for running locally.
const [host, port] = (process.env.AWS_LAMBDA_HTTP_ENDPOINT || '127.0.0.1:3000').split(':');

const s3 = new S3Client({});
const app = express();
app.use(express.json({ limit: '1mb' }));

const envId = randomUUID().slice(0, 8); // identifies this execution environment
let inflight = 0;

app.get('/health', (req, res) => res.json({ status: 'ok', envId }));

// 1. Customer places an order: save it to S3. The Event Function takes over from here.
app.post('/orders', async (req, res) => {
  try {
    const { orderId, items } = req.body ?? {};
    const validItems =
      Array.isArray(items) && items.length > 0 &&
      items.every(i => typeof i.name === 'string' && Number.isFinite(i.price) && i.price >= 0 &&
                       Number.isInteger(i.qty) && i.qty >= 1);
    if (typeof orderId !== 'string' || !/^[A-Za-z0-9-]{1,40}$/.test(orderId) || !validItems) {
      return res.status(400).json({ error: 'Send orderId and items (name, price, qty)' });
    }
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: `orders/order-${orderId}.json`,
      Body: JSON.stringify({ orderId, items, receivedAt: new Date().toISOString() }),
      ContentType: 'application/json'
    }));
    console.log(JSON.stringify({ event: 'order_saved', orderId }));
    res.status(202).json({ orderId, status: 'received' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save the order' });
  }
});

// 2. Check the status: the Event Function writes the result to processed/
app.get('/orders/:id', async (req, res) => {
  try {
    if (!/^[A-Za-z0-9-]{1,40}$/.test(req.params.id)) return res.status(400).json({ error: 'Bad order id' });
    const out = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: `processed/order-${req.params.id}.json` }));
    res.json(JSON.parse(await out.Body.transformToString()));
  } catch (err) {
    if (err.name === 'NoSuchKey') return res.status(202).json({ orderId: req.params.id, status: 'processing' });
    console.error(err);
    res.status(500).json({ error: 'Could not read the order' });
  }
});

// 3. Concurrency demo: each request waits 2 seconds (like waiting on a database)
app.get('/slow', async (req, res) => {
  inflight++;
  const inflightAtStart = inflight;
  await new Promise(r => setTimeout(r, 2000));
  inflight--;
  res.json({ envId, inflightAtStart });
});

app.listen(Number(port), host, () => console.log(`Listening on ${host}:${port}`));

// Lambda sends SIGTERM before it removes an environment
process.on('SIGTERM', () => process.exit(0));
```

### 2. Install and deploy

```bash
cd orders-api
npm install --omit=dev
aws lambda-web deploy --name orders-api --code .
cd ..
```

Press Enter at the prompt. The command prints your HTTPS endpoint.

### 3. Give the Web Function access to S3

The deploy creates a role named `awscli-lambdaweb-orders-api` (confirm the name in IAM). Save this as `iam/orders-api-policy.json`, replace `BUCKET`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:PutObject", "Resource": "arn:aws:s3:::REPLACE_BUCKET/orders/*" },
    { "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::REPLACE_BUCKET/processed/*" }
  ]
}
```

```bash
aws iam put-role-policy --role-name awscli-lambdaweb-orders-api --policy-name orders-api-s3 --policy-document file://iam/orders-api-policy.json
```

### 4. Smoke test (a deployment can show Active even when requests fail)

```bash
export URL=https://YOUR-ENDPOINT
curl $URL/health
```

## Try it

```bash
# place an order
curl -X POST $URL/orders -H "content-type: application/json" -d @sample-order.json

# check the result (shows "processing" until the Event Function finishes)
curl $URL/orders/1001

# 20 requests at once, each waits 2 seconds. They finish in about 2 to 3 seconds in total
time (for i in $(seq 1 20); do curl -s $URL/slow & done; wait)
```

Use a new `orderId` in `sample-order.json` for each new order, or you will overwrite order 1001. If Lambda starts a few environments, you may see more than one `envId` in the `/slow` answers. That is normal.

## Troubleshooting

- `Could not save the order`: the Web Function role has no S3 permission (Part 2, step 3), or the bucket name in `index.js` is wrong.
- No email: check the SNS subscription is confirmed, `TOPIC_ARN` is correct, and the role has `sns:Publish`. Check the CloudWatch logs of `order-processor`.
- The function never runs: check the S3 trigger prefix is `orders/` and the file name ends with `.json`.
- Error 502 from the Web Function: the server must listen on the host and port in the `AWS_LAMBDA_HTTP_ENDPOINT` environment variable (the code above does).
- `is not valid JSON` error from the Web Function: use `-d @sample-order.json` with the `@` (without it, curl sends the file name as text), and run the command in the folder that has the file.

## Things to remember

- The Web Function endpoint is public by default and your app must do its own authentication. `--auth-type IamAuth` requires signed requests.
- Never write the Event Function result under the same S3 prefix that triggers it. It would loop and cost money.
- Do not keep per-request data in global variables in a Web Function. Many requests share one process.

## Clean up

```bash
aws lambda-web delete-web-function --function-name orders-api
```

This does **not** delete the role `awscli-lambdaweb-orders-api`, the deployment files under `lambda-web/orders-api/` in the S3 bucket named `awscli-lambdaweb-ACCOUNT_ID-us-east-1-an`, or the CloudWatch log groups. Delete those yourself. Also delete the `order-processor` function and its role, the SNS topic, and the demo bucket (empty it first). Check your Billing page the next day.

## Sources

- AWS docs: https://docs.aws.amazon.com/lambda/latest/dg/web-functions-create.html
- AWS News Blog: https://aws.amazon.com/blogs/aws/announcing-aws-lambda-web-functions-for-fast-consistent-web-app-performance-anywhere/
