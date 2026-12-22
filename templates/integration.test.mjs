import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { CLIENT_NAME, ApiError } from "./client.ts";
import { authorize } from "./auth.ts";

const cases = JSON.parse(readFileSync(new URL("./fixtures.json",import.meta.url),"utf8"));

async function exercise(t, fixture, fail = false) {
  let received;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const chunks = [];
    for await (const part of req) chunks.push(part);
    received = {method:req.method, path:url.pathname, query:[...url.searchParams], headers:req.headers, body:Buffer.concat(chunks).toString()};
    res.writeHead(fail ? 401 : fixture.status, {"Content-Type":"application/json"});
    res.end(fail ? '{"error":"unauthorized"}' : fixture.empty ? "" : JSON.stringify(fixture.result));
  });
  await new Promise((resolve,reject)=>server.on("error", reject).listen(0,"127.0.0.1",resolve));
  t.after(()=>server.close());
  const client = new CLIENT_NAME({
    baseUrl:"http://127.0.0.1:"+server.address().port+"/v1",
    credentials:fixture.credentials,
  });
  const send = () => client[fixture.operation](fixture.input);
  if (fail) return assert.rejects(send, err => err instanceof ApiError && err.status === 401);
  const result = await send();
  assert.equal(received.method, fixture.method);
  assert.equal(received.path, fixture.path);
  assert.deepEqual(received.query.sort(), fixture.query.sort());
  for(const [key,value] of Object.entries(fixture.headers)) assert.equal(received.headers[key],value);
  assert.deepEqual(received.body ? JSON.parse(received.body) : undefined, fixture.input.body);
  assert.deepEqual(result, fixture.empty ? undefined : fixture.result);
}

for (const fixture of cases) test(fixture.method + " " + fixture.path, t=>exercise(t,fixture));
test("maps HTTP errors to ApiError",t=>exercise(t,cases[0],true));
test("respects anonymous access and rejects missing credentials",async()=>{
  for(const fixture of cases){
    const headers=new Headers();
    const query=new URLSearchParams();
    const request=authorize(fixture.security,{},headers,query);
    if(fixture.security.some(group=>group.length===0)){
      await request;
      assert.equal([...headers].length,0);
      assert.equal(query.size,0);
    }else{
      await assert.rejects(request,/Missing credentials/);
    }
  }
});
