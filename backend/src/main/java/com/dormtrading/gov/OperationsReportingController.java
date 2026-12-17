package com.dormtrading.gov;

import com.dormtrading.catalog.ListingValidation;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin")
public class OperationsReportingController {
    private final OperationsReportingService reports;

    public OperationsReportingController(OperationsReportingService reports) {
        this.reports = reports;
    }

    @GetMapping("/dashboard")
    public OperationsReportingService.Dashboard dashboard(
            @AuthenticationPrincipal Jwt jwt, @RequestParam(required = false) String zone) {
        return reports.dashboard(ListingValidation.requireUserId(jwt), zone);
    }

    @GetMapping("/senior/statistics/monthly-disputes")
    public OperationsReportingService.MonthlyDisputes disputes(
            @RequestParam(required = false) String month,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        return reports.monthlyDisputes(month, page, size);
    }
}
