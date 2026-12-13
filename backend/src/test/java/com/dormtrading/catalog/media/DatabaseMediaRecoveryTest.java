package com.dormtrading.catalog.media;

import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.config.PostgresTestContainer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;

class DatabaseMediaRecoveryTest extends BaseIntegrationTest {
    @Autowired JdbcTemplate db;
    @TempDir Path temp;

    @Test
    void restoresMediaMetadataAndItsImageFromTheSameQuiescedCheckpoint() throws Exception {
        var postgres = PostgresTestContainer.getInstance();
        String user = postgres.getUsername();
        String restoreDb = "restore_" + UUID.randomUUID().toString().replace("-", "");
        String archive = "/tmp/" + restoreDb + ".dump";
        UUID owner = UUID.randomUUID();
        UUID backedUp = UUID.randomUUID();
        UUID afterBackup = UUID.randomUUID();
        String key = "2026/12/" + backedUp + ".jpg";
        String newKey = "2026/12/" + afterBackup + ".jpg";
        var sourceFiles = new LocalDiskMediaStorage(temp.resolve("source").toString());
        var recoveredFiles = new LocalDiskMediaStorage(temp.resolve("restored").toString());
        byte[] image = MediaMagicBytesUnitTest.sampleJpeg();
        db.update("""
                INSERT INTO thanh_viens(user_id, email, mat_khau_hash, ho_ten, mssv, marketplace_demo)
                VALUES (?, ?, 'fixture', 'Phục hồi thử', ?, TRUE)
                """, owner, "restore_" + owner + "@student.edu.vn", owner.toString().substring(0, 12));
        try {
            insertImage(backedUp, owner, key, image, sourceFiles);
            Instant checkpoint = Instant.now();
            exec(postgres, "pg_dump", "--username", user, "--format=custom", "--file", archive, postgres.getDatabaseName());
            Path imageBackup = Files.copy(sourceFiles.resolveSafePath(key), temp.resolve("image-backup.jpg"));

            insertImage(afterBackup, owner, newKey, image, sourceFiles);
            Instant simulatedIncident = Instant.now();
            exec(postgres, "createdb", "--username", user, "--template=template0", restoreDb);
            exec(postgres, "pg_restore", "--exit-on-error", "--username", user, "--dbname", restoreDb, archive);
            recoveredFiles.store(key, Files.readAllBytes(imageBackup));
            try (var connection = DriverManager.getConnection(
                    "jdbc:postgresql://" + postgres.getHost() + ":" + postgres.getMappedPort(5432) + "/" + restoreDb,
                    user, postgres.getPassword());
                 var query = connection.prepareStatement("SELECT storage_key, size_bytes FROM media_files WHERE id = ?")) {
                query.setObject(1, backedUp);
                try (var row = query.executeQuery()) {
                    assertThat(row.next()).isTrue();
                    assertThat(row.getLong("size_bytes")).isEqualTo(image.length);
                    assertThat(Files.readAllBytes(recoveredFiles.resolveSafePath(row.getString("storage_key")))).isEqualTo(image);
                }
                query.setObject(1, afterBackup);
                try (var row = query.executeQuery()) {
                    assertThat(row.next()).isFalse();
                }
                assertThat(Files.exists(recoveredFiles.resolveSafePath(newKey))).isFalse();
            }
            System.out.printf("DOT2_RECOVERY rto=%dms checkpointAge=%dms postCheckpointFixturesMissing=1%n",
                    Duration.between(simulatedIncident, Instant.now()).toMillis(),
                    Duration.between(checkpoint, simulatedIncident).toMillis());
        } finally {
            exec(postgres, "dropdb", "--if-exists", "--username", user, restoreDb);
            exec(postgres, "rm", "-f", archive);
            db.update("DELETE FROM thanh_viens WHERE user_id = ?", owner);
        }
    }

    private void insertImage(UUID id, UUID owner, String key, byte[] image, LocalDiskMediaStorage storage) throws Exception {
        storage.store(key, image);
        String sha = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(image));
        db.update("""
                INSERT INTO media_files(id, owner_id, storage_key, content_type, size_bytes, sha256)
                VALUES (?, ?, ?, 'image/jpeg', ?, ?)
                """, id, owner, key, image.length, sha);
    }

    private void exec(PostgresTestContainer postgres, String... command) throws Exception {
        var result = postgres.execInContainer(command);
        assertThat(result.getExitCode()).withFailMessage("%s: %s", command[0], result.getStderr()).isZero();
    }
}
