package com.dormtrading;

import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.EnableScheduling;

// Integration tests invoke jobs explicitly after setting up their clocks, mailboxes and data.
// A fixed delay alone still allows the first execution during context startup.
@Configuration(proxyBeanMethods = false)
@Profile("!test")
@EnableScheduling
class SchedulingConfiguration {
}
