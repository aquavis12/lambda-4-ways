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
