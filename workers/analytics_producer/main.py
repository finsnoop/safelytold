"""Analytics producer.

Consumes the same platform event stream as the case consumer and writes one
de-identified MetricObservation per event to the analytics database, so the
/analytics staff surface and management report self-populate from real
operation — no manual data entry, no seeds.

Dimensions are strictly categorical and never reporter-identifying: plan
families, status buckets and risk bands only. The analytics service applies a
privacy floor (cohort suppression) on every read.
"""

from __future__ import annotations

import asyncio

import aio_pika
from pydantic import ValidationError
from safelytold_common.analytics import MetricObservation
from safelytold_common.config import settings
from safelytold_common.db import session_factory
from safelytold_common.events import CloudEvent

from .metrics import observations_for

QUEUE = 'safelytold.analytics-consumer'


async def handle_event(event: CloudEvent) -> None:
    payloads = observations_for(event.type, event.data or {})
    if not payloads:
        return
    async with session_factory()() as session:
        for payload in payloads:
            session.add(
                MetricObservation(
                    tenant_id=event.tenant_id,
                    period=event.time.date(),
                    **payload,
                )
            )
        await session.commit()


async def main() -> None:
    connection = await aio_pika.connect_robust(settings().rabbitmq_url)
    async with connection:
        channel = await connection.channel()
        await channel.set_qos(prefetch_count=50)
        exchange = await channel.declare_exchange('safelytold.events', aio_pika.ExchangeType.TOPIC, durable=True)
        queue = await channel.declare_queue(
            QUEUE,
            durable=True,
            arguments={'x-queue-type': 'quorum', 'x-delivery-limit': 5},
        )
        await queue.bind(exchange, routing_key='#')
        async with queue.iterator() as messages:
            async for message in messages:
                async with message.process(requeue=False):
                    try:
                        event = CloudEvent.model_validate_json(message.body)
                        await handle_event(event)
                    except ValidationError:
                        raise


if __name__ == '__main__':
    asyncio.run(main())