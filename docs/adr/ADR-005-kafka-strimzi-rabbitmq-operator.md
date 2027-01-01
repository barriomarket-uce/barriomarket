# ADR-005 — Kafka (Strimzi) para eventos de dominio y RabbitMQ (Cluster Operator) para colas de trabajo

- **Estado:** Aceptada
- **Fecha:** 2026-11-17
- **Requerimientos relacionados:** REQ-15, REQ-16

## Contexto

La plataforma necesita dos estilos de mensajería asíncrona (§5.2, §6.1):

- **Eventos de dominio** con orden por partición y posibilidad de *replay*: pedidos, asignaciones y facturación.
- **Colas de trabajo** con enrutamiento, prioridad, reintentos y DLQ: OCR de catálogos, envío de emails y RIDE.

El Learner Lab no ofrece Amazon MSK ni Amazon MQ, y el proyecto no usa charts ni imágenes de Bitnami (§13.5). Todo debe caber en nodos t3.medium.

## Decisión

> **Alcance (2026-12-28):** sin facturación ([ADR-016](ADR-016-recorte-13-servicios.md)). El tópico `billing-events` se retira en BM-64 (hecho el 2027-01-01); hoy existen además `fleet-events` y `tenant-events`.

- **Kafka con Strimzi (KRaft)** instalado con el chart oficial `oci://quay.io/strimzi-helm/strimzi-kafka-operator` y los CR `Kafka` y `KafkaNodePool` (`infra/k8s/academy/kafka.yaml`): 1 nodo con rol controller + broker, `replication.factor=1`, PVC gp3 de 5 GiB y heap de 512 MiB.
  - Tópicos: `order-ready-topic` (particionado por `tenant_id`), `order-events` y `billing-events`.
  - Esquemas Avro registrados en **Apicurio Registry** (API compatible con Confluent en `/apis/ccompat/v7`), compatibilidad BACKWARD; esquemas versionados en `libs/contracts/avro`. Desde BM-62 los guarda en Kafka (almacenamiento `kafkasql`), en tres tópicos de 1 partición que no vencen: `kafkasql-journal`, `kafkasql-snapshots` y `registry-events`. Por eso se despliega después de Kafka y de sus tópicos.
- **RabbitMQ con el RabbitMQ Cluster Operator oficial** y un CR `RabbitmqCluster` de 1 réplica (512 MiB): colas de trabajo con TTL, prioridad y DLQ (por ejemplo `ai.catalog.ocr`).
- En local, Docker Compose levanta los mismos brokers (Kafka KRaft, Apicurio, RabbitMQ) con los mismos tópicos, colas y esquemas.

## Alternativas consideradas

- **Amazon MSK y Amazon MQ:** descartadas. No están disponibles en AWS Academy Learner Lab y su costo por hora no cabe en el tope de USD 20 (ADR-013).
- **AWS Glue Schema Registry o Confluent Schema Registry:** descartadas en favor de Apicurio, que corre in-cluster, usa el Kafka que ya existe para guardar los esquemas y expone una API compatible con los serializadores Avro.
- **Apicurio en memoria:** se usó hasta BM-62. Un reinicio borraba los esquemas, y los eventos pendientes no se podían leer.
- **Apicurio sobre PostgreSQL:** descartada. Necesita un esquema y un rol más en la RDS, y `kafkasql` cabe en la misma memoria.
- **Charts o imágenes de Bitnami para Kafka y RabbitMQ:** descartados. Desde el 28-08-2025 sus imágenes versionadas pasaron a `bitnamilegacy` y no reciben parches.
- **Un solo broker para ambos estilos:** descartado. Kafka no ofrece DLQ ni prioridad nativas; RabbitMQ no ofrece *replay* ni orden por partición.

## Consecuencias

**Positivas**

- Mismos tópicos, claves de partición, colas y esquemas en local, QA y PROD.
- Operadores oficiales con CRDs declarativos, instalados por `scripts/academy/deploy-platform.sh`.

**Negativas**

- Con un solo broker y `replication.factor=1`, la caída del pod de Kafka detiene la publicación hasta su recuperación; no hay tolerancia a fallos del broker.
- Apicurio no arranca sin Kafka: termina, y Kubernetes o Docker lo inician otra vez hasta que Kafka responde. Con Kafka caído después, sigue sirviendo los esquemas que ya tiene.
- Los datos de Kafka y RabbitMQ se pierden en cada `down.sh`; ninguna prueba debe depender de eventos de un ciclo anterior.
- Kafka, su operador y Apicurio consumen ≈ 1,6 GiB del presupuesto de memoria del clúster (§13.4).
