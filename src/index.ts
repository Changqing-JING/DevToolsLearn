import { ChildProcess } from 'child_process';
import { DevToolsClient } from './DevToolsClient.js';
import { DevToolsEndpointManager } from './DevToolsEndpointManager.js';
import { NodeProcessManager } from './NodeProcessManager.js';

async function main(): Promise<void> {
  let nodeProcess: ChildProcess | null = null;
  
  try {
    const processManager = new NodeProcessManager();
    const { process, port } = await processManager.launchNodeWithDevTools();
    nodeProcess = process;
    
    console.log('Getting DevTools endpoints...');
    const endpointManager = new DevToolsEndpointManager();
    const endpoint = await endpointManager.getFirstEndpoint(port);
    
    console.log('Connecting to DevTools...');
    
    const client = new DevToolsClient();
    await client.connect(endpoint.webSocketDebuggerUrl);
    
    // Initialize DevTools debugging domains
    await client.initialize();
    
    // Wait for the WASM debugging session to complete
    console.log('Waiting for WASM debugging to complete...');
    await client.waitForCompletion();
    console.log('WASM debugging session finished!');
    
    await client.close();
    
  } catch (error) {
    console.error('Error:', error);
  } finally {
    if (nodeProcess) {
      NodeProcessManager.terminateProcess(nodeProcess);
    }
  }
}

main().catch(console.error);