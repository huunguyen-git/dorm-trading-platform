package com.dormtrading.iam;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.dormtrading.common.BaseIntegrationTest;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@AutoConfigureMockMvc
class UserAvatarApiTest extends BaseIntegrationTest {

    @Autowired
    private MockMvc mvc;

    @Autowired
    private JdbcTemplate db;

    @Autowired
    private PasswordEncoder encoder;

    @Autowired
    private ObjectMapper json;

    private String seedMemberAndLogin(String email, String mssv, String status) throws Exception {
        UUID userId = UUID.randomUUID();
        db.update(
                """
                INSERT INTO thanh_viens (user_id, email, mat_khau_hash, ho_ten, mssv, email_verified, profile_approved, trang_thai_tai_khoan, diem_uy_tin)
                VALUES (?, ?, ?, 'Nguyễn Test Avatar', ?, TRUE, ?, ?, 110)
                """,
                userId,
                email,
                encoder.encode("AvatarPass!2026"),
                mssv,
                "HOAT_DONG".equals(status),
                status
        );
        MvcResult loginResult = mvc.perform(
                        org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/v1/auth/login")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(json.writeValueAsString(java.util.Map.of(
                                        "email", email,
                                        "password", "AvatarPass!2026",
                                        "client", "mobile"
                                )))
                )
                .andExpect(status().isOk())
                .andReturn();
        return json.readTree(loginResult.getResponse().getContentAsString()).get("token").asText();
    }

    private static byte[] createPortraitTestPng() throws Exception {
        BufferedImage img = new BufferedImage(120, 90, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setColor(new Color(44, 92, 138));
        g.fillRect(0, 0, 120, 90);
        g.setColor(new Color(235, 224, 210));
        g.fillOval(38, 16, 44, 44);
        g.setColor(new Color(30, 32, 34));
        g.fillRect(30, 60, 60, 30);
        g.dispose();
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        ImageIO.write(img, "png", baos);
        return baos.toByteArray();
    }

    private static byte[] createUniformSkinTonePng() throws Exception {
        BufferedImage img = new BufferedImage(120, 120, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setColor(new Color(210, 155, 130));
        g.fillRect(0, 0, 120, 120);
        g.dispose();
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        ImageIO.write(img, "png", baos);
        return baos.toByteArray();
    }

    @Test
    void migrationV20ColumnsExistAndAvatarUploadActivatesImmediatelyWithoutModeration() throws Exception {
        List<String> cols = db.queryForList(
                """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'thanh_viens'
                  AND column_name IN ('avatar_object_key', 'avatar_content_type', 'avatar_updated_at', 'avatar_safety_status')
                """,
                String.class
        );
        assertThat(cols).containsExactlyInAnyOrder(
                "avatar_object_key", "avatar_content_type", "avatar_updated_at", "avatar_safety_status"
        );

        String email = "avatar." + UUID.randomUUID().toString().substring(0, 8) + "@gm.uit.edu.vn";
        String token = seedMemberAndLogin(email, "2252" + System.nanoTime() % 10000, "HOAT_DONG");

        MockMultipartFile file = new MockMultipartFile(
                "file",
                "selfie.png",
                "image/png",
                createPortraitTestPng()
        );

        MvcResult uploadRes = mvc.perform(
                        multipart("/api/v1/profile/me/avatar")
                                .file(file)
                                .header("Authorization", "Bearer " + token)
                )
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").exists())
                .andReturn();

        String avatarUrl = json.readTree(uploadRes.getResponse().getContentAsString()).get("avatarUrl").asText();
        assertThat(avatarUrl).startsWith("/api/v1/avatars/").contains("?v=");

        // Must NOT trigger manual moderation queue
        Boolean pendingReReview = db.queryForObject(
                "SELECT cho_duyet_lai FROM thanh_viens WHERE email = ?",
                Boolean.class,
                email
        );
        assertThat(pendingReReview).isFalse();

        // /auth/me & /profile/me immediately reflect avatarUrl
        mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").value(avatarUrl));

        mvc.perform(get("/api/v1/profile/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").value(avatarUrl))
                .andExpect(jsonPath("$.profileStatus").value("DA_DUYET"));

        // Public GET works without Authorization (permitAll)
        mvc.perform(get(avatarUrl))
                .andExpect(status().isOk())
                .andExpect(header().exists("ETag"));

        // Delete removes avatar immediately
        mvc.perform(delete("/api/v1/profile/me/avatar").header("Authorization", "Bearer " + token))
                .andExpect(status().isNoContent());

        mvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.avatarUrl").doesNotExist());

        String pathWithoutQuery = avatarUrl.substring(0, avatarUrl.indexOf('?'));
        mvc.perform(get(pathWithoutQuery)).andExpect(status().isNotFound());
    }

    @Test
    void safetyScannerRejectsExplicitOrSpoofedAvatarAndBlocksLockedAccount() throws Exception {
        String email = "unsafe." + UUID.randomUUID().toString().substring(0, 8) + "@gm.uit.edu.vn";
        String token = seedMemberAndLogin(email, "2253" + System.nanoTime() % 10000, "HOAT_DONG");

        // Spoofed non-image
        MockMultipartFile spoofed = new MockMultipartFile(
                "file",
                "fake.jpg",
                "image/jpeg",
                "not-an-image".getBytes(StandardCharsets.UTF_8)
        );
        mvc.perform(multipart("/api/v1/profile/me/avatar").file(spoofed).header("Authorization", "Bearer " + token))
                .andExpect(status().isBadRequest());

        // Unsafe uniform skin-tone image
        MockMultipartFile unsafeImg = new MockMultipartFile(
                "file",
                "sample.png",
                "image/png",
                createUniformSkinTonePng()
        );
        mvc.perform(multipart("/api/v1/profile/me/avatar").file(unsafeImg).header("Authorization", "Bearer " + token))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("AVATAR_REJECTED_UNSAFE"));

        // Locked account rejected with 403
        String lockedEmail = "locked." + UUID.randomUUID().toString().substring(0, 8) + "@gm.uit.edu.vn";
        String lockedToken = seedMemberAndLogin(lockedEmail, "2254" + System.nanoTime() % 10000, "BI_KHOA");
        MockMultipartFile cleanFile = new MockMultipartFile(
                "file",
                "avatar.png",
                "image/png",
                createPortraitTestPng()
        );
        mvc.perform(multipart("/api/v1/profile/me/avatar").file(cleanFile).header("Authorization", "Bearer " + lockedToken))
                .andExpect(status().isForbidden());
    }
}
