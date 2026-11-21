# ====== Stage 1: build with JDK 11 ======
FROM maven:3.8-eclipse-temurin-11 AS builder
WORKDIR /build
ARG MAVEN_MIRROR=
RUN if [ -n "$MAVEN_MIRROR" ]; then \
      mkdir -p /root/.m2 \
      && printf '%s\n' '<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0">' \
        '  <mirrors><mirror><id>custom-mirror</id><name>Custom Maven mirror</name>' \
        "    <url>$MAVEN_MIRROR</url><mirrorOf>central</mirrorOf></mirror></mirrors>" \
        '</settings>' > /root/.m2/settings.xml; \
    fi
COPY pom.xml .
RUN mvn -B dependency:go-offline
COPY src ./src
RUN mvn -B clean package -DskipTests

# ====== Stage 2: runtime JRE 11 ======
FROM eclipse-temurin:11-jre
WORKDIR /app
ENV TZ=Asia/Shanghai \
    JAVA_OPTS="-Xms256m -Xmx768m"

COPY --from=builder /build/target/ai-mate-core.jar /app/ai-mate-core.jar

# eclipse-temurin already provides curl for the container healthcheck.
RUN ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && echo $TZ > /etc/timezone

EXPOSE 8080
ENTRYPOINT ["sh", "-c", "java $JAVA_OPTS -Djava.security.egd=file:/dev/./urandom -jar /app/ai-mate-core.jar"]
