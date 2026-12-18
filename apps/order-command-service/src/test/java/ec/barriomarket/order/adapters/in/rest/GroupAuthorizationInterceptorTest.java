package ec.barriomarket.order.adapters.in.rest;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.method.HandlerMethod;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class GroupAuthorizationInterceptorTest {

    private final GroupAuthorizationInterceptor interceptor = new GroupAuthorizationInterceptor();

    @SuppressWarnings("unused")
    static class Endpoints {
        @AllowedGroups({Group.TENANT_OWNER, Group.TENANT_STAFF})
        public void merchantOnly() {
        }

        public void notAnnotated() {
        }
    }

    private static HandlerMethod handler(String name) throws NoSuchMethodException {
        return new HandlerMethod(new Endpoints(), Endpoints.class.getMethod(name));
    }

    private static MockHttpServletRequest withGroups(String groups) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        if (groups != null) request.addHeader("X-User-Groups", groups);
        return request;
    }

    @Test
    void letsAMemberOfAnAllowedGroupThrough() throws Exception {
        assertThat(interceptor.preHandle(withGroups("TENANT_STAFF"), new MockHttpServletResponse(),
                handler("merchantOnly"))).isTrue();
    }

    @Test
    void rejectsOtherGroups() {
        assertThatThrownBy(() -> interceptor.preHandle(withGroups("CUSTOMER,COURIER"), new MockHttpServletResponse(),
                handler("merchantOnly")))
                .isInstanceOf(GroupNotAllowedException.class)
                .satisfies(e -> assertThat(((GroupNotAllowedException) e).allowed())
                        .containsExactly(Group.TENANT_OWNER, Group.TENANT_STAFF));
    }

    @Test
    void rejectsACallerWithoutGroups() {
        assertThatThrownBy(() -> interceptor.preHandle(withGroups(null), new MockHttpServletResponse(),
                handler("merchantOnly"))).isInstanceOf(GroupNotAllowedException.class);
    }

    @Test
    void deniesAnEndpointWithoutAllowedGroups() {
        assertThatThrownBy(() -> interceptor.preHandle(withGroups("GLOBAL_ADMIN"), new MockHttpServletResponse(),
                handler("notAnnotated")))
                .isInstanceOf(GroupNotAllowedException.class)
                .hasMessage("This operation is not available");
    }

    @Test
    void ignoresHandlersThatAreNotControllerMethods() throws Exception {
        assertThat(interceptor.preHandle(withGroups(null), new MockHttpServletResponse(), new Object())).isTrue();
    }

    @Test
    void everyOrderEndpointDeclaresItsGroups() {
        Method[] endpoints = Arrays.stream(OrderController.class.getDeclaredMethods())
                .filter(m -> m.isAnnotationPresent(PostMapping.class))
                .toArray(Method[]::new);

        assertThat(endpoints).hasSize(5)
                .allSatisfy(m -> assertThat(m.getAnnotation(AllowedGroups.class)).as(m.getName()).isNotNull());
    }
}
