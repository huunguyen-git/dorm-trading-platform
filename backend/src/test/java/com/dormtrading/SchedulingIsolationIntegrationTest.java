package com.dormtrading;

import static org.assertj.core.api.Assertions.assertThat;

import com.dormtrading.common.BaseIntegrationTest;
import com.dormtrading.gov.ReportEvidenceCleanup;
import com.dormtrading.iam.auth.OtpDelivery;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;

class SchedulingIsolationIntegrationTest extends BaseIntegrationTest {
    static class Probe {
        @Scheduled(initialDelay = 60000, fixedDelay = 60000)
        void run() {}
    }

    @Test
    void productionRegistersScheduledMethods() {
        try (var context = new AnnotationConfigApplicationContext()) {
            context.getEnvironment().setActiveProfiles("prod");
            context.register(SchedulingConfiguration.class, Probe.class);
            context.refresh();
            assertThat(context.getBean(ScheduledAnnotationBeanPostProcessor.class).getScheduledTasks()).hasSize(1);
        }
    }

    @Test
    void testProfileLeavesJobsAvailableOnlyForExplicitCalls(@Autowired ApplicationContext context) {
        assertThat(context.getBeansOfType(ScheduledAnnotationBeanPostProcessor.class)).isEmpty();
        assertThat(context.getBean(OtpDelivery.class)).isNotNull();
        assertThat(context.getBean(ReportEvidenceCleanup.class)).isNotNull();
    }
}
