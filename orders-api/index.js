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
