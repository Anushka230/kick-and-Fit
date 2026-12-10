package com.kicksfits.dashboard;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.lang.reflect.Method;
import org.junit.jupiter.api.Test;

/** The Gemini response shape is parsed without any network call. */
class GeminiParseTest {
    @Test
    void extractsJsonEvenWhenWrappedInProse() throws Exception {
        Method m = Class.forName("com.kicksfits.dashboard.catalog.AiService").getDeclaredMethod("parseGemini", ObjectMapper.class, String.class);
        m.setAccessible(true);
        String resp = "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Here: {\\\"name\\\":\\\"Runner\\\",\\\"sizesVisible\\\":[]} done\"}]}}]}";
        JsonNode node = (JsonNode) m.invoke(null, new ObjectMapper(), resp);
        assertThat(node.get("name").asText()).isEqualTo("Runner");
        assertThat(node.get("sizesVisible")).isEmpty();
    }

    @Test
    void rejectsAnAnswerWithNoJson() throws Exception {
        Method m = Class.forName("com.kicksfits.dashboard.catalog.AiService").getDeclaredMethod("parseGemini", ObjectMapper.class, String.class);
        m.setAccessible(true);
        org.junit.jupiter.api.Assertions.assertThrows(java.lang.reflect.InvocationTargetException.class,
                () -> m.invoke(null, new ObjectMapper(), "{\"candidates\":[]}"));
    }
}
