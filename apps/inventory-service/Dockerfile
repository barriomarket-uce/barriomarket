# syntax=docker/dockerfile:1.7
# inventory-service (Java 21, Spring Boot 3.5). Build context: repository root.
#   docker buildx build -f apps/inventory-service/Dockerfile -t barriomarket/inventory-service:local --load .

# The jar does not depend on the target architecture: build once on the native platform
# (no QEMU emulation of Maven) and copy the layers into each target image.
# Ubuntu instead of Alpine: protoc and protoc-gen-grpc-java, which Maven runs, need glibc.
FROM --platform=$BUILDPLATFORM eclipse-temurin:21.0.13.1_2-jdk-noble AS build
# Maven itself, outside of the shared cache: the wrapper runs it as soon as its folder exists, also while another
# build is still copying it there
ENV MAVEN_USER_HOME=/opt/maven
WORKDIR /src

# Parent POM only (-N), so the image keeps building when the root pom aggregates more modules
COPY mvnw pom.xml ./
COPY .mvn/ .mvn/
RUN --mount=type=cache,target=/root/.m2 sh mvnw -B -q -N install

# Shared libraries (libs/java) installed in the local repository of the build stage
COPY libs/java/ libs/java/
RUN --mount=type=cache,target=/root/.m2 \
    sh mvnw -B -q -f libs/java/outbox/pom.xml install -DskipTests \
 && sh mvnw -B -q -f libs/java/web-identity/pom.xml install -DskipTests

# Avro and gRPC contracts used by the code generators, then the service itself
COPY libs/contracts/avro/ libs/contracts/avro/
COPY libs/contracts/proto/ libs/contracts/proto/
COPY apps/inventory-service/pom.xml apps/inventory-service/
COPY apps/inventory-service/src/ apps/inventory-service/src/
RUN --mount=type=cache,target=/root/.m2 \
    sh mvnw -B -q -f apps/inventory-service/pom.xml package -DskipTests \
 && java -Djarmode=tools -jar apps/inventory-service/target/inventory-service-*.jar \
      extract --layers --launcher --destination /out

FROM eclipse-temurin:21.0.13.1_2-jre-alpine
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app -h /app app
WORKDIR /app
# Least to most frequently changed layers
COPY --from=build /out/dependencies/ ./
COPY --from=build /out/spring-boot-loader/ ./
COPY --from=build /out/snapshot-dependencies/ ./
COPY --from=build /out/application/ ./
USER 10001:10001
# 512 MiB container limit: 60% heap leaves room for metaspace, code cache, threads and buffers
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=60 -XX:+UseSerialGC -XX:ReservedCodeCacheSize=64m"
EXPOSE 8080 9090
ENTRYPOINT ["java", "org.springframework.boot.loader.launch.JarLauncher"]
