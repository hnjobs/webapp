# The war is the same for every platform
FROM --platform=$BUILDPLATFORM maven:3.10.2-eclipse-temurin-27 AS build

WORKDIR /build
COPY pom.xml .
RUN --mount=type=cache,target=/root/.m2 mvn --batch-mode dependency:go-offline
COPY src src
RUN --mount=type=cache,target=/root/.m2 mvn --batch-mode --update-snapshots verify

FROM jetty:12.1.16-jdk25

RUN java -jar "$JETTY_HOME/start.jar" --add-modules=ee11-deploy

COPY --from=build /build/target/HnJobs-1.0-SNAPSHOT.war webapps/ROOT.war
