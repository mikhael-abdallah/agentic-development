# Sharing a cost comparison

Set the USD rates under the A/B results. Export JSON, save a local copy or
copy the experiment link to carry those values with both designs. Anyone
with that link can see the prices. Use illustrative rates for public links.

“Use as browser default” is an explicit choice for future sessions. Opening a
link changes the active experiment only. Experiments without a price card
use the AWS defaults. The optional pricing object has version 1, currency
USD and a complete table. Invalid cards are rejected on import.

SVG exports try alternate paths around components. If no path is clear,
separate the nodes on the canvas or use JSON to keep their exact positions.

## Database reference

The default rates use [AWS RDS PostgreSQL pricing in Northern Virginia](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/20261218175724/us-east-1/index.csv)
from December 18, 2026. Prices are in USD, On-Demand, Single-AZ.

| Class | vCPUs | Memory | Hourly | AWS SKU |
| --- | ---: | ---: | ---: | --- |
| db.m6g.large | 2 | 8 GiB | $0.159 | NW6VUGAHAQ6UY55B |
| db.m6g.xlarge | 4 | 16 GiB | $0.318 | BR9ZXPSP744T8M8U |

gp3 storage costs $0.115 per provisioned GB-month (SKU KYVYY29G957PKY3B).
Each shard or replica uses its own storage allocation. Custom base rates
retain the 2× hourly ratio.

[Hardware specifications](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.DBInstanceClass.Summary.html)
describe each instance. The steady traffic examples assume three active
queries per two vCPUs, with mean read and write times of 16 and 26 ms.
These are simulator assumptions. Memory, disk and network saturation are
outside this estimate. Editing the price tier in A/B changes billing only.

## AWS component prices

The December 2026 US East (N. Virginia) price lists linked in Learn provide
unit prices. Resource sizing, hours, traffic and data volumes are
scenario assumptions. Existing saved prices take precedence until reset.

| Component | Reference | Default USD |
| --- | --- | ---: |
| Service instance or consumer | Fargate Linux x86, 1 vCPU and 2 GB | $0.04937/hour |
| Load balancer | Application Load Balancer with one assumed LCU | $0.0305/hour |
| Cache | ElastiCache for Valkey cache.t4g.small | $0.0256/hour |
| Client | No gateway fee assumed | $0 |
| Internet egress | Billable GB after shared allowances | $0.09/GB for first 10 TB |

The default egress estimate uses 150 billable GB (250 GB less 100 GB available).
The next 40 TB, next 100 TB and remaining traffic cost $0.085, $0.07 and
$0.05 per GB respectively. Changing the unit price uses a flat rate.
Legacy price cards without the optional tiered flag keep their flat rate
even at $0.09 per GB. Enable AWS egress volume tiers at that rate to opt in.

### Amazon SQS FIFO

Each accepted publication adds one send. Each delivery adds one receive,
including failed and in-flight deliveries. Only successes add a delete.
Rejections occur before the send. We assume one message up to 64 KB per
operation, without batching, empty polls, redelivery or encryption charges.

Sum the operations across queues and divide by all client arrivals including
warmup. Multiply by the monthly client volume. With positive demand and no
arrival sample the estimate is unavailable. A short replay with a backlog
can defer receives and deletes, making the estimate look artificially low.

Apply the [SQS allowance](https://aws.amazon.com/sqs/pricing/) once per
architecture. The first million requests are free if still available, then
requests cost $0.50 per million up to 100 billion, $0.40 per million up to
200 billion and $0.35 per million above that. One million successful
messages with three operations each therefore cost $1 with the allowance.
