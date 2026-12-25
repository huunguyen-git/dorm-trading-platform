package com.dormtrading.order;

import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Read-only admin-wide transaction listing (admin-web /transactions).
 * Protected by ROLE_MODERATOR (includes SENIOR_ADMIN) via /api/v1/admin/** in SecurityConfig.
 */
@RestController
@RequestMapping("/api/v1/admin/transactions")
public class AdminTransactionController {

    private static final CacheControl PRIVATE_NO_STORE = CacheControl.noStore().cachePrivate();

    private final TransactionHandoverService handoverService;

    public AdminTransactionController(TransactionHandoverService handoverService) {
        this.handoverService = handoverService;
    }

    @GetMapping
    public ResponseEntity<TransactionDtos.AdminTransactionPageDto> listTransactions(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String q,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        TransactionDtos.AdminTransactionPageDto result = handoverService.listAdminTransactions(status, q, page, size);
        return ResponseEntity.ok()
                .cacheControl(PRIVATE_NO_STORE)
                .header(HttpHeaders.PRAGMA, "no-cache")
                .body(result);
    }
}
