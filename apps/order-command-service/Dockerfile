# syntax=docker/dockerfile:1.7
# order-command-service (Java 21, Spring Boot 3.5). Build context: repository root.
#   docker buildx build -f apps/order-command-service/Dockerfile -t barriomarket/order-command-service:local --load .

# The jar does not depend on the target architecture: build once on the native platform
# (no QEMU emulation of Maven) and copy the layers into each target image.
# Ubuntu instead of Alpine: protoc and protoc-gen-grpc-java, which Maven runs, need glibc.
FROM --platform=$BUILDPLATFORM eclipse-temurin:21.0.13.1_2-jdk-noble AS build
# Maven itself, outside of the shared cache: the wrapper runs it as soon as its folder exists, also while another
# build is still copying it there
ENV MAVEN_USER_HOME=/opt/maven
WORKDIR /src

# Two steps cannot pass files to each other through a cache mount: Docker may clean it, or give an empty one to the
# next step, and Maven would not find the parent POM. So /root/.m2 has only what can be downloaded again, and the parent
# POM (alone, -N) and the libraries of the project go in a layer, /opt/project. The tmpfs keeps them out of the cache,
# which the builds of the other images use at the same time.
COPY mvnw pom.xml ./
COPY .mvn/ .mvn/
COPY libs/java/ libs/java/
RUN --mount=type=cache,target=/root/.m2 \
    --mount=type=tmpfs,target=/root/.m2/repository/ec/barriomarket \
    sh mvnw -B -q -N install \
 && sh mvnw -B -q -f libs/java/outbox/pom.xml install -DskipTests \
 && sh mvnw -B -q -f libs/java/web-identity/pom.xml install -DskipTests \
 && sh mvnw -B -q -f libs/java/kafka-consumer/pom.xml install -DskipTests \
 && sh mvnw -B -q -f libs/java/database/pom.xml install -DskipTests \
 && cp -r /root/.m2/repository/ec/barriomarket /opt/project

# Avro and gRPC contracts used by the code generators, then the service itself
COPY libs/contracts/avro/ libs/contracts/avro/
COPY libs/contracts/proto/ libs/contracts/proto/
COPY apps/order-command-service/pom.xml apps/order-command-service/
COPY apps/order-command-service/src/ apps/order-command-service/src/
RUN --mount=type=cache,target=/root/.m2 \
    --mount=type=tmpfs,target=/root/.m2/repository/ec/barriomarket \
    cp -r /opt/project/. /root/.m2/repository/ec/barriomarket/ \
 && sh mvnw -B -q -f apps/order-command-service/pom.xml package -DskipTests \
 && java -Djarmode=tools -jar apps/order-command-service/target/order-command-service-*.jar \
      extract --layers --launcher --destination /out

FROM eclipse-temurin:21.0.13.1_2-jre-alpine
# gcompat: glibc loader for the native library of snappy-java, which decompresses fleet-events
# (fleet-dispatch-engine produces it with Snappy); without it the consumer cannot read the topic on musl
RUN apk add --no-cache gcompat \
 && addgroup -S -g 10001 app && adduser -S -u 10001 -G app -h /app app
WORKDIR /app
# Least to most frequently changed layers
COPY --from=build /out/dependencies/ ./
COPY --from=build /out/spring-boot-loader/ ./
COPY --from=build /out/snapshot-dependencies/ ./
COPY --from=build /out/application/ ./
USER 10001:10001
# 512 MiB container limit: 60% heap leaves room for metaspace, code cache, threads and buffers
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=60 -XX:+UseSerialGC -XX:ReservedCodeCacheSize=64m"
EXPOSE 8080
ENTRYPOINT ["java", "org.springframework.boot.loader.launch.JarLauncher"]
