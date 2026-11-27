# Étape 1 : Compilation Maven (Build multi-stage)
FROM maven:3.9-eclipse-temurin-8-alpine AS builder
WORKDIR /build

# Copie du pom.xml et téléchargement des dépendances
COPY pom.xml .
RUN mvn dependency:go-offline -B

# Compilation et packaging de l'uber-JAR
COPY src ./src
RUN mvn clean package -DskipTests

# Étape 2 : Image d'exécution légère JRE 8
FROM eclipse-temurin:8-jre-alpine
WORKDIR /app

# Création du dossier de stockage des fichiers et photos reçus
RUN mkdir -p /app/storage/uploads

# Copie du JAR exécutable depuis l'étape de build
COPY --from=builder /build/target/projet-backend-1.0.0.jar app.jar

# Exposition du port WebSocket
EXPOSE 8887

# Volume pour persister les fichiers reçus
VOLUME ["/app/storage/uploads"]

# Lancement du serveur distribué
ENV PORT=8887
CMD ["java", "-jar", "app.jar"]
