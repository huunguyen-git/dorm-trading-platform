package com.dormtrading.common;

import com.dormtrading.config.PostgresTestContainer;
import io.restassured.RestAssured;
import io.restassured.response.Response;
import java.util.Arrays;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Base Integration Test dùng chung cho toàn bộ module:
 * - Tự động nạp PostgreSQL Testcontainer qua Singleton pattern
 * - Tự động chạy toàn bộ migration Flyway trên CSDL test
 * - Cấu hình cổng ngẫu nhiên cho REST Assured
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
public abstract class BaseIntegrationTest {

    @LocalServerPort
    protected int serverPort;

    private static final PostgresTestContainer POSTGRES_CONTAINER = PostgresTestContainer.getInstance();

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES_CONTAINER::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES_CONTAINER::getUsername);
        registry.add("spring.datasource.password", POSTGRES_CONTAINER::getPassword);
    }

    @BeforeEach
    void setUpRestAssured() {
        RestAssured.baseURI = "http://localhost";
        RestAssured.port = serverPort;
        RestAssured.enableLoggingOfRequestAndResponseIfValidationFails();
    }

    protected void reportP95(String endpoint, Supplier<Response> request) {
        request.get().then().statusCode(200);
        long[] elapsed = new long[20];
        for (int i = 0; i < elapsed.length; i++) {
            long start = System.nanoTime();
            request.get().then().statusCode(200);
            elapsed[i] = (System.nanoTime() - start) / 1_000_000;
        }
        Arrays.sort(elapsed);
        System.out.printf("DOT2_P95 %s n=%d p95=%dms%n", endpoint, elapsed.length,
                elapsed[(int) Math.ceil(elapsed.length * 0.95) - 1]);
    }
}
