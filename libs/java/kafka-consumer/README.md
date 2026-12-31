# shared-kafka-consumer

Error handling shared by the Kafka consumers of the Java services:

- a record that cannot be deserialized (`DeserializationException` raised through Spring's
  `ErrorHandlingDeserializer`) is logged at WARN with topic, partition and offset, and skipped;
- a record whose schema the registry does not know (HTTP 404) is skipped the same way, but only after asking
  10 more times, one per second. Apicurio reads the schemas from Kafka when it starts, and for a moment it answers
  404 to the ones that it has not read yet. A schema that is really lost would block the partition forever;
- any other answer that will not change by asking again (4xx) is skipped at once;
- a schema that could not be read because the registry is **unavailable** is not a bad record: connection
  failures, timeouts and 5xx answers are retried, and the event is applied once the registry is back;
- any other error is retried with exponential backoff (0.5 s doubling up to 30 s) **without limit**,
  and the record is never skipped: the partition waits until it is applied. A 404 that comes after one of these
  errors is in this group too: it is what a restart of Apicurio looks like.

## Why a library

It is a correctness rule, not a convenience: a copy that drifts (a `maxAttempts`, a different
classification, a dead-letter recoverer) would drop events silently and no test of the other
service would notice. `order-command-service` (tenant-events, fleet-events), `order-query-service`
(order-events, order-ready-topic, fleet-events), `payment-service` and `inventory-service` (order-events) use it.
Listeners and Avro mappings stay in each service.

## Usage

```java
@Bean
CommonErrorHandler kafkaErrorHandler() {
    return ConsumerErrorHandlers.skipUndeserializableRetryForever("order event");
}
```

With a single `CommonErrorHandler` bean, Spring Boot wires it into the default listener container
factory. Configure the consumer with `ErrorHandlingDeserializer` as key/value deserializer and the
real deserializer as its delegate.

One application must have **one** `CommonErrorHandler` bean, even with several listeners: with two, Spring
Boot wires none and the default one skips a record after 10 attempts.

## Counting the skipped events

`SkippedEventsMeter` is the counter of the events that were lost, by `reason`: `undeserializable` (the ones above) and
`invalid` (impossible data, which the listener reports with `invalid()`). Each service gives it the name of its metric:

```java
@Bean
SkippedEventsMeter skippedOrderEvents(MeterRegistry registry) {
    return new SkippedEventsMeter(registry, "payment.order.events.skipped", "Order events that were skipped",
            "order-events");
}

@Bean
CommonErrorHandler orderEventsErrorHandler(SkippedEventsMeter skipped) {
    DefaultErrorHandler handler = ConsumerErrorHandlers.skipUndeserializableRetryForever("record of order-events");
    handler.setRetryListeners(skipped);
    return handler;
}
```
