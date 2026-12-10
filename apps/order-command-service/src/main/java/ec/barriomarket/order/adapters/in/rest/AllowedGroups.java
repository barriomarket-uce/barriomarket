package ec.barriomarket.order.adapters.in.rest;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Groups allowed to call an endpoint (RBAC). {@link GroupAuthorizationInterceptor} answers 403 before
 * the body is read when the caller belongs to none of them. Every endpoint of the API must carry it:
 * an endpoint without the annotation is denied.
 */
@Documented
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
public @interface AllowedGroups {

    Group[] value();
}
