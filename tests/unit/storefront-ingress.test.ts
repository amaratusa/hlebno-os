import { describe, expect, it } from "vitest";
import { gatewayContext } from "../../src/server/services/storefront-ingress";
const key="A".repeat(43);
const env={STOREFRONT_GATEWAY_ONLY:"1",STOREFRONT_GATEWAY_KEY:key,DEMO_MODE:"0"} as NodeJS.ProcessEnv;
const request=(k=key,ip="192.0.2.1")=>new Headers({"x-hlebno-storefront-key":k,"x-hlebno-client-ip":ip});
describe("private storefront ingress",()=>{
  it("requires explicit isolated mode, non-demo marker, and a key",()=>{
    expect(gatewayContext(request(),{})).toBeNull();
    expect(gatewayContext(request(),{...env,STOREFRONT_GATEWAY_ONLY:"0"})).toBeNull();
    expect(gatewayContext(request(),{...env,DEMO_MODE:"1"})).toBeNull();
    expect(gatewayContext(request(),{...env,STOREFRONT_GATEWAY_KEY:"weak"})).toBeNull();
  });
  it("rejects absent, incorrect, and combined headers",()=>{
    for(const k of ["","B".repeat(43),key+","+key])expect(gatewayContext(request(k),env)).toBeNull();
  });
  it("accepts only canonical literal IP input from the authenticated peer",()=>{
    for(const ip of ["","example.org","127.0.0.1, 192.0.2.1","fe80::1%eth0"])expect(gatewayContext(request(key,ip),env)).toBeNull();
    expect(gatewayContext(request(),env)).toEqual({ip:"192.0.2.1"});
    expect(gatewayContext(request(key,"2001:db8::1"),env)).toEqual({ip:"2001:db8::1"});
  });
});
