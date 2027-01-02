package com.dormtrading.catalog.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * Resolves ISBN-13 metadata from a local university textbook registry first, then
 * falls back to Open Library and Google Books public APIs with tight timeouts and caching.
 */
@Service
public class IsbnLookupService {

    private static final Logger log = LoggerFactory.getLogger(IsbnLookupService.class);

    public record BookMetadata(
            String isbn13,
            String title,
            List<String> authors,
            String publisher,
            String publishYear
    ) {
    }

    /**
     * Built-in registry of popular university textbooks used across ĐHQG-HCM / UIT so lookup
     * works reliably even without internet connectivity.
     */
    private static final Map<String, BookMetadata> BUILTIN_BOOKS = Map.ofEntries(
            Map.entry("9780133943030", new BookMetadata(
                    "9780133943030",
                    "Software Engineering (10th Edition)",
                    List.of("Ian Sommerville"),
                    "Pearson",
                    "2015"
            )),
            Map.entry("9780131489066", new BookMetadata(
                    "9780131489066",
                    "Applying UML and Patterns: An Introduction to Object-Oriented Analysis and Design",
                    List.of("Craig Larman"),
                    "Prentice Hall",
                    "2004"
            )),
            Map.entry("9780262046305", new BookMetadata(
                    "9780262046305",
                    "Introduction to Algorithms (4th Edition)",
                    List.of("Thomas H. Cormen", "Charles E. Leiserson", "Ronald L. Rivest", "Clifford Stein"),
                    "MIT Press",
                    "2022"
            )),
            Map.entry("9780134685991", new BookMetadata(
                    "9780134685991",
                    "Effective Java (3rd Edition)",
                    List.of("Joshua Bloch"),
                    "Addison-Wesley",
                    "2018"
            )),
            Map.entry("9780133594140", new BookMetadata(
                    "9780133594140",
                    "Computer Networking: A Top-Down Approach",
                    List.of("James F. Kurose", "Keith W. Ross"),
                    "Pearson",
                    "2016"
            )),
            Map.entry("9781119800361", new BookMetadata(
                    "9781119800361",
                    "Operating System Concepts (10th Edition)",
                    List.of("Abraham Silberschatz", "Peter Baer Galvin", "Greg Gagne"),
                    "Wiley",
                    "2018"
            )),
            Map.entry("9780133970777", new BookMetadata(
                    "9780133970777",
                    "Fundamentals of Database Systems (7th Edition)",
                    List.of("Ramez Elmasri", "Shamkant B. Navathe"),
                    "Pearson",
                    "2015"
            )),
            Map.entry("9781259676512", new BookMetadata(
                    "9781259676512",
                    "Discrete Mathematics and Its Applications (8th Edition)",
                    List.of("Kenneth H. Rosen"),
                    "McGraw-Hill",
                    "2018"
            )),
            Map.entry("9781285741550", new BookMetadata(
                    "9781285741550",
                    "Calculus: Early Transcendentals (8th Edition)",
                    List.of("James Stewart"),
                    "Cengage Learning",
                    "2015"
            )),
            Map.entry("9786047367269", new BookMetadata(
                    "9786047367269",
                    "Giáo trình Giải tích 1",
                    List.of("ĐHQG-HCM"),
                    "NXB ĐHQG-HCM",
                    "2019"
            ))
    );

    private final AiListingProperties properties;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final Map<String, Optional<BookMetadata>> cache = new ConcurrentHashMap<>();

    public IsbnLookupService(AiListingProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(properties.getIsbnTimeoutMs()))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
    }

    public Optional<BookMetadata> lookup(String rawIsbn) {
        Optional<String> normalizedOpt = BarcodeScannerService.normalizeToValidIsbn13(rawIsbn);
        if (normalizedOpt.isEmpty()) {
            return Optional.empty();
        }
        String isbn13 = normalizedOpt.get();

        BookMetadata builtin = BUILTIN_BOOKS.get(isbn13);
        if (builtin != null) {
            return Optional.of(builtin);
        }

        Optional<BookMetadata> cached = cache.get(isbn13);
        if (cached != null) {
            return cached;
        }

        if (!properties.isIsbnLookupEnabled()) {
            return Optional.empty();
        }

        Optional<BookMetadata> fetched = queryOpenLibrary(isbn13)
                .or(() -> queryGoogleBooks(isbn13));
        if (cache.size() < 500) {
            cache.put(isbn13, fetched);
        }
        return fetched;
    }

    private Optional<BookMetadata> queryOpenLibrary(String isbn13) {
        try {
            String url = "https://openlibrary.org/api/books?bibkeys=ISBN:" + isbn13 + "&format=json&jscmd=data";
            HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofMillis(properties.getIsbnTimeoutMs()))
                    .header("Accept", "application/json")
                    .header("User-Agent", "UniPass-DormTrading/1.0")
                    .GET()
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200 || response.body() == null || response.body().isBlank()) {
                return Optional.empty();
            }
            JsonNode root = objectMapper.readTree(response.body());
            JsonNode book = root.path("ISBN:" + isbn13);
            if (book.isMissingNode() || !book.isObject()) {
                return Optional.empty();
            }
            String title = book.path("title").asText("").strip();
            if (title.isEmpty()) {
                return Optional.empty();
            }
            List<String> authors = new ArrayList<>();
            for (JsonNode author : book.path("authors")) {
                String name = author.path("name").asText("").strip();
                if (!name.isEmpty()) {
                    authors.add(name);
                }
            }
            String publisher = null;
            JsonNode publishers = book.path("publishers");
            if (publishers.isArray() && !publishers.isEmpty()) {
                String name = publishers.get(0).path("name").asText("").strip();
                if (!name.isEmpty()) {
                    publisher = name;
                }
            }
            String publishYear = extractYear(book.path("publish_date").asText(""));
            return Optional.of(new BookMetadata(isbn13, title, List.copyOf(authors), publisher, publishYear));
        } catch (Exception e) {
            log.debug("Open Library ISBN lookup failed for {}: {}", isbn13, e.getMessage());
            return Optional.empty();
        }
    }

    private Optional<BookMetadata> queryGoogleBooks(String isbn13) {
        try {
            String url = "https://www.googleapis.com/books/v1/volumes?q=isbn:" + isbn13;
            HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofMillis(properties.getIsbnTimeoutMs()))
                    .header("Accept", "application/json")
                    .GET()
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200 || response.body() == null || response.body().isBlank()) {
                return Optional.empty();
            }
            JsonNode root = objectMapper.readTree(response.body());
            JsonNode items = root.path("items");
            if (!items.isArray() || items.isEmpty()) {
                return Optional.empty();
            }
            JsonNode info = items.get(0).path("volumeInfo");
            String title = info.path("title").asText("").strip();
            if (title.isEmpty()) {
                return Optional.empty();
            }
            List<String> authors = new ArrayList<>();
            for (JsonNode author : info.path("authors")) {
                String name = author.asText("").strip();
                if (!name.isEmpty()) {
                    authors.add(name);
                }
            }
            String publisher = info.path("publisher").asText("").strip();
            String publishYear = extractYear(info.path("publishedDate").asText(""));
            return Optional.of(new BookMetadata(
                    isbn13,
                    title,
                    List.copyOf(authors),
                    publisher.isEmpty() ? null : publisher,
                    publishYear
            ));
        } catch (Exception e) {
            log.debug("Google Books ISBN lookup failed for {}: {}", isbn13, e.getMessage());
            return Optional.empty();
        }
    }

    private static String extractYear(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        var m = java.util.regex.Pattern.compile("\\b(19|20)\\d{2}\\b").matcher(raw);
        return m.find() ? m.group() : null;
    }
}
