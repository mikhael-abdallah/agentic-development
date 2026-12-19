# Sharing a cost comparison

Set the USD rates under the A/B results. Export JSON, save a local copy or
copy the experiment link to carry those values with both designs. Anyone
with that link can see the prices. Use illustrative rates for public links.

“Use as browser default” is an explicit choice for future sessions. Opening a
link changes the active experiment only. Experiments without a price card
use the example rates. The optional pricing object has version 1, currency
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
retain the 2× hourly ratio. The other price inputs are illustrative.

[Hardware specifications](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.DBInstanceClass.Summary.html)
describe each instance. The steady traffic examples assume three active
queries per two vCPUs, with mean read and write times of 16 and 26 ms.
These are simulator assumptions. Memory, disk and network saturation are
outside this estimate. Editing the price tier in A/B changes billing only.
