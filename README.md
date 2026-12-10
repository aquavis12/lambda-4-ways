# Lambda Event Function + Web Function demo

A small order service built with two kinds of AWS Lambda: a **Web Function** (Node.js, Express) that receives orders, and an **Event Function** (Python) that processes them when the order file lands in S3. Made for the V Cloud AI YouTube video "AWS Lambda is NOT Just Lambda Anymore".

This is demo code. The Web Function URL is public by default, so delete everything after you practise. Check the AWS Lambda docs for current Regions, runtimes and pricing.

## Step-by-step

Demo story: a customer places an order through the Web Function API. The order file lands in S3. The Event Function processes it, saves the result and sends an email.

    curl POST /orders  ->  Web Function  ->  S3 orders/  ->  Event Function  ->  S3 processed/ + email (SNS)
    curl GET /orders/1001 reads processed/ and shows the result

Replace these placeholders everywhere: BUCKET (your bucket), ACCOUNT_ID, REGION, TOPIC_ARN.

## Before you record (do this once, then rehearse the whole demo once)

0. Region: Web Functions launched in only five Regions (per the AWS launch post): us-east-1 (N. Virginia), us-east-2 (Ohio), us-west-2 (Oregon), ap-northeast-1 (Tokyo), eu-west-1 (Ireland). Mumbai (ap-south-1) was NOT in that list. Use us-east-1 for everything (S3, SNS, both functions) and check the AWS docs for newer Regions.
   Check the CLI: `aws lambda-web help` (if the command is missing, run `aws update`).

1. S3 bucket (keep Block Public Access on)
   `aws s3 mb s3://BUCKET --region REGION`

2. SNS topic and email
   - Console: SNS, Create topic, type Standard, name `orders`. Leave encryption OFF (an encrypted topic can block alarms and other publishers).
   - Create subscription: protocol Email, your address. Confirm the email.
   - Copy the topic ARN.

3. Event Function (Python)
   - IAM role `order-processor-role`: trust policy `iam/lambda-trust-policy.json`, attach the managed policy AWSLambdaBasicExecutionRole, add the inline policy from `iam/order-processor-policy.json` (replace BUCKET and the topic ARN).
   - Lambda, Create function, Author from scratch, name `order-processor`, runtime Python 3.13, use the existing role above.
   - Paste `order-processor/lambda_function.py`, Deploy.
   - Configuration, Environment variables: `TOPIC_ARN` = your topic ARN.
   - Add trigger: S3, your bucket, event type All object create events, Prefix `orders/`, Suffix `.json`. Accept the recursion warning: it is safe because results go to `processed/`.
   - Optional test: upload `sample-order.json` as `orders/order-1001.json` and check the email and logs.

4. Web Function (Node.js 24)
   - Edit `orders-api/index.js`: set BUCKET to your bucket name.
   - `cd orders-api && npm ci --omit=dev`
   - `aws lambda-web deploy --name orders-api --code .`  (press Enter at the prompt). It prints the HTTPS endpoint.
   - The deploy creates a role named `awscli-lambdaweb-orders-api` (confirm in IAM). Give it S3 access:
     `aws iam put-role-policy --role-name awscli-lambdaweb-orders-api --policy-name orders-api-s3 --policy-document file://iam/orders-api-policy.json`
   - Smoke test right after every deploy (a revision can show Active even when requests fail):
     `curl ENDPOINT_URL/health`

## Demo flow on camera

1. Show the architecture slide.
2. Event Function: show the code (short), the S3 trigger with the `orders/` prefix, the environment variable.
3. Web Function: show the code (a normal Express server), the endpoint in the console.
4. Place an order:
   `curl -X POST ENDPOINT_URL/orders -H "content-type: application/json" -d @sample-order.json`
   It answers: received.
5. The email arrives. Open CloudWatch Logs of `order-processor` and show the event.
6. Check the result: `curl ENDPOINT_URL/orders/1001` shows processed, itemCount, total.
7. Concurrency: send 20 requests at once, each waits 2 seconds:
   `time (for i in $(seq 1 20); do curl -s ENDPOINT_URL/slow & done; wait)`
   Expected: about 2 to 3 seconds in total, with the same envId in the answers. Say: one environment is serving many requests together, an Event Function handles one request per environment.
   (If Lambda starts a few environments you may see more than one envId. That is fine, explain it.)

## Gotchas to mention

- The Web Function endpoint is public by default (the app must do its own authentication). `--auth-type IamAuth` requires signed requests. Delete the demo afterwards.
- Do not write the Event Function result under the same S3 prefix that triggers it (infinite loop).
- Do not keep per-request data in global variables in a Web Function (many requests share one process).
- Web Functions: Node.js 24 on Arm64 at launch. Check the Regions and runtime again before recording.

## Clean up after recording

- `aws lambda-web delete-web-function --function-name orders-api`
  This does not delete: the role `awscli-lambdaweb-orders-api`, the deployment files under `lambda-web/orders-api/` in the S3 bucket `awscli-lambdaweb-ACCOUNT_ID-REGION-an`, and the CloudWatch log groups. Delete those yourself.
- Delete the Lambda function `order-processor`, its role, and its log group.
- Delete the SNS topic and subscription.
- Empty and delete the demo bucket.
- Check Billing the next day.

## Files

- `orders-api/index.js`, `orders-api/package.json`: Web Function (Express, Node.js 24)
- `order-processor/lambda_function.py`: Event Function (Python)
- `iam/*.json`: policies (replace the placeholders)
- `sample-order.json`: order to send
- `s3-test-event.json`: test event for the Lambda console (replace the bucket name)

Tested locally: the Web Function code (with a local fake S3) and the Event Function code (with fake clients). The AWS deploy steps come from the AWS docs and were not run in a real account. Rehearse once in your account.
