package com.dormtrading.iam;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import javax.crypto.spec.SecretKeySpec;
import com.dormtrading.iam.auth.AccountRestrictedFailure;
import com.dormtrading.iam.auth.AuthFailure;
import com.dormtrading.iam.auth.AuthService;
import com.dormtrading.review.moderation.ReviewAppealAccess;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.authorization.AuthorizationManager;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.security.oauth2.server.resource.InvalidBearerTokenException;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.oauth2.server.resource.web.BearerTokenAuthenticationEntryPoint;
import org.springframework.security.oauth2.server.resource.web.access.BearerTokenAccessDeniedHandler;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.security.web.access.intercept.RequestAuthorizationContext;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

@Configuration
class SecurityConfig {

    private static final class RestrictedBearerTokenException extends AuthenticationException {
        final AccountRestrictedFailure failure;

        RestrictedBearerTokenException(AccountRestrictedFailure failure) {
            super(failure.getMessage(), failure);
            this.failure = failure;
        }
    }

    @Bean
    JwtDecoder jwtDecoder(@Value("${app.jwt.secret}") String encodedKey) {
        byte[] key = Base64.getDecoder().decode(encodedKey);
        if (key.length < 32)
            throw new IllegalArgumentException("JWT_SECRET requires at least 32 Base64-encoded key bytes");
        var decoder = NimbusJwtDecoder.withSecretKey(new SecretKeySpec(key, "HmacSHA256")).build();
        decoder.setJwtValidator(
                new DelegatingOAuth2TokenValidator<>(JwtValidators.createDefaultWithIssuer("dorm-trading"),
                        new JwtTimestampValidator(java.time.Duration.ZERO),
                        new JwtClaimValidator<>(JwtClaimNames.EXP, java.util.Objects::nonNull)));
        return decoder;
    }

    @Bean
    SecurityFilterChain apiSecurity(HttpSecurity http, AuthService authService, ObjectMapper objectMapper,
            ReviewAppealAccess reviewAppealAccess) throws Exception {
        var defaultEntryPoint = new BearerTokenAuthenticationEntryPoint();
        var defaultAccessDenied = new BearerTokenAccessDeniedHandler();

        AuthenticationEntryPoint entryPoint = (request, response, authException) -> {
            if (authException instanceof RestrictedBearerTokenException restricted) {
                response.setStatus(HttpStatus.FORBIDDEN.value());
                response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                response.setCharacterEncoding(StandardCharsets.UTF_8.name());
                objectMapper.writeValue(response.getWriter(), restricted.failure.toBody());
            } else {
                defaultEntryPoint.commence(request, response, authException);
            }
        };

        AccessDeniedHandler accessDeniedHandler = (request, response, accessDeniedException) -> {
            var auth = SecurityContextHolder.getContext().getAuthentication();
            if (auth instanceof JwtAuthenticationToken jwtAuth) {
                var activeRestriction = authService.findActiveRestriction(jwtAuth.getToken());
                if (activeRestriction.isPresent()) {
                    response.setStatus(HttpStatus.FORBIDDEN.value());
                    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                    response.setCharacterEncoding(StandardCharsets.UTF_8.name());
                    objectMapper.writeValue(response.getWriter(), activeRestriction.get().toBody());
                    return;
                }
            }
            defaultAccessDenied.handle(request, response, accessDeniedException);
        };

        // Only these routes admit a verified mobile session for a review-triggered lock.
        // Restricted users still have no member or admin authority.
        AuthorizationManager<RequestAuthorizationContext> reviewComplaintAccess = (authentication, context) -> {
            if (!(authentication.get() instanceof JwtAuthenticationToken jwt) || !jwt.isAuthenticated()) {
                return new AuthorizationDecision(false);
            }
            if (jwt.getAuthorities().stream().anyMatch(authority -> "ROLE_MEMBER".equals(authority.getAuthority()))) {
                return new AuthorizationDecision(true);
            }
            return new AuthorizationDecision("mobile".equals(jwt.getToken().getClaimAsString("client"))
                    && reviewAppealAccess.findSourceReview(UUID.fromString(jwt.getToken().getSubject())) != null);
        };

        return http.csrf(AbstractHttpConfigurer::disable)
                .cors(Customizer.withDefaults())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .headers(headers -> headers.cacheControl(Customizer.withDefaults()))
                .exceptionHandling(ex -> ex
                        .authenticationEntryPoint(entryPoint)
                        .accessDeniedHandler(accessDeniedHandler))
                .authorizeHttpRequests(auth -> auth
                        // /error là forward nội bộ: chặn nó biến mọi 4xx/5xx thật thành 403.
                        .requestMatchers("/error").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/health").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/register", "/api/v1/auth/login",
                                "/api/v1/auth/refresh",
                                "/api/v1/auth/otp/resend", "/api/v1/auth/otp/verify", "/api/v1/auth/password/reset")
                        .permitAll()
                        .requestMatchers("/api/v1/auth/**").authenticated()
                        .requestMatchers("/api/v1/profile/**").authenticated()
                        .requestMatchers("/api/v1/admin/senior/**").hasRole("SENIOR_ADMIN")
                        .requestMatchers("/api/v1/admin/disputes/**").hasRole("MODERATOR")
                        .requestMatchers("/api/v1/admin/**").hasRole("MODERATOR")
                        .requestMatchers(HttpMethod.GET,
                                "/api/v1/orders/{id}/dispute",
                                "/api/v1/orders/{id}/dispute/evidence/{attachmentId}")
                        .authenticated()
                        .requestMatchers(HttpMethod.POST, "/api/v1/orders/{id}/dispute/**").hasRole("MEMBER")
                        .requestMatchers(HttpMethod.GET, "/api/v1/listings/mine", "/api/v1/listings/quota")
                        .hasRole("MEMBER")
                        .requestMatchers(HttpMethod.POST, "/api/v1/media/images").hasRole("MEMBER")
                        .requestMatchers(HttpMethod.POST, "/api/v1/listings", "/api/v1/listings/**").hasRole("MEMBER")
                        .requestMatchers(HttpMethod.PUT, "/api/v1/listings/**").hasRole("MEMBER")
                        .requestMatchers(HttpMethod.DELETE, "/api/v1/listings/**").hasRole("MEMBER")
                        .requestMatchers(HttpMethod.GET,
                                "/api/v1/categories",
                                "/api/v1/locations",
                                "/api/v1/media/{id}",
                                "/api/v1/avatars/{userId:[0-9a-fA-F-]{36}}",
                                "/api/v1/listings",
                                "/api/v1/listings/{id:[0-9a-fA-F-]{36}}",
                                "/api/v1/sellers/{sellerId}/reviews")
                        .permitAll()
                        .requestMatchers(HttpMethod.GET,
                                "/api/v1/transactions",
                                "/api/v1/transactions/{id}",
                                "/api/v1/transactions/{id}/handover-photo",
                                "/api/v1/transactions/{id}/handover-photos/{photoId}",
                                "/api/v1/orders/{id:[0-9a-fA-F-]{36}}",
                                "/api/v1/reviews/evidence/{evidenceId}",
                                "/api/v1/orders/{orderId}/review")
                        .authenticated()
                        .requestMatchers(HttpMethod.POST, "/api/v1/transactions/**").hasRole("MEMBER")
                        .requestMatchers(HttpMethod.GET,
                                "/api/v1/review-complaints/reasons",
                                "/api/v1/review-complaints/received",
                                "/api/v1/review-complaints/notifications",
                                "/api/v1/review-complaints/chat-evidence-options")
                        .access(reviewComplaintAccess)
                        .requestMatchers(HttpMethod.POST,
                                "/api/v1/review-complaints",
                                "/api/v1/review-complaints/evidence",
                                "/api/v1/review-complaints/{id}/withdraw",
                                "/api/v1/review-complaints/supplemental/{requestId}/respond")
                        .access(reviewComplaintAccess)
                        .requestMatchers("/api/v1/**").hasRole("MEMBER")
                        .anyRequest().denyAll())
                .oauth2ResourceServer(server -> server
                        .authenticationEntryPoint(entryPoint)
                        .accessDeniedHandler(accessDeniedHandler)
                        .jwt(jwt -> jwt.jwtAuthenticationConverter(token -> {
                            try {
                                var user = authService.me(token);
                                var roles = user.roles().stream()
                                        .map(role -> new SimpleGrantedAuthority("ROLE_" + role)).toList();
                                return new JwtAuthenticationToken(token, roles);
                            } catch (AccountRestrictedFailure e) {
                                throw new RestrictedBearerTokenException(e);
                            } catch (AuthFailure e) {
                                throw new InvalidBearerTokenException("Session is invalid");
                            }
                        })))
                .build();
    }

    @Bean
    UrlBasedCorsConfigurationSource corsConfigurationSource(@Value("${app.cors.origins}") List<String> origins) {
        var cors = new CorsConfiguration();
        cors.setAllowedOrigins(origins);
        cors.setAllowCredentials(true);
        cors.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        cors.setAllowedHeaders(List.of("Authorization", "Content-Type", "Idempotency-Key"));
        cors.setExposedHeaders(List.of("WWW-Authenticate", "Retry-After"));
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", cors);
        return source;
    }
}
