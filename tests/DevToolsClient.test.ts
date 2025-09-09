import { describe, it } from "mocha";
import { ChildProcess } from 'child_process';
import { DevToolsClient, WasmLocalVariable } from '../src/DevToolsClient.js';
import { DevToolsEndpointManager } from '../src/DevToolsEndpointManager.js';
import { NodeProcessManager } from '../src/NodeProcessManager.js';
import { Protocol } from 'devtools-protocol';
import assert from 'assert';

describe("DevToolsClient", () => {
  it("should debug WASM and extract local variables using callback", async function() {
    // Increase timeout for this test since it involves spawning processes
    this.timeout(30000);
    
    let nodeProcess: ChildProcess | null = null;
    let actualLocalVariables: WasmLocalVariable[] = [];
    let breakpointHit = false;
    
    try {
      const processManager = new NodeProcessManager(9234); // Use different port for tests
      const { process, port } = await processManager.launchNodeWithDevTools();
      nodeProcess = process;
      
      console.log('Getting DevTools endpoints...');
      const endpointManager = new DevToolsEndpointManager();
      const endpoint = await endpointManager.getFirstEndpoint(port);
      
      console.log('Connecting to DevTools...');
      
      const client = new DevToolsClient();
      
      // Register the breakpoint callback
      client.setBreakpointCallback(async (callFrames: Protocol.Debugger.CallFrame[], reason: string, hitBreakpoints?: string[]) => {
        console.log('\n*** BREAKPOINT CALLBACK TRIGGERED ***');
        console.log(`Reason: ${reason}, Hit breakpoints: ${JSON.stringify(hitBreakpoints)}`);
        
        breakpointHit = true;
        
        // Extract WASM local variables
        actualLocalVariables = await client.extractWasmLocalVariables(callFrames);
        
        console.log('*** CALLBACK: Found local variables:', actualLocalVariables);
      });
      
      await client.connect(endpoint.webSocketDebuggerUrl);
      
      // Initialize DevTools debugging domains
      await client.initialize();
      
      // Wait for the WASM debugging session to complete
      console.log('Waiting for WASM debugging to complete...');
      await client.waitForCompletion();
      console.log('WASM debugging session finished!');
      
      await client.close();
      
      // Assert that the breakpoint was hit
      assert(breakpointHit, 'Breakpoint callback should have been triggered');
      
      // Assert that we found the expected local variables
      assert(actualLocalVariables.length >= 2, `Expected at least 2 local variables, found ${actualLocalVariables.length}`);
      
      // Assert specific variable values
      const var0 = actualLocalVariables.find(v => v.name === '$var0' || v.name === '0');
      const var1 = actualLocalVariables.find(v => v.name === '$var1' || v.name === '1');
      
      assert(var0, 'Should find $var0 or local variable 0');
      assert(var1, 'Should find $var1 or local variable 1');
      
      // Assert the values are correct (1 and 2 from the WASM function)
      assert.strictEqual(var0.value, 1, 'Local variable 0 should have value 1');
      assert.strictEqual(var1.value, 2, 'Local variable 1 should have value 2');
      
    } catch (error) {
      console.error('Test error:', error);
      throw error;
    } finally {
      if (nodeProcess) {
        NodeProcessManager.terminateProcess(nodeProcess);
      }
    }
  });
});
