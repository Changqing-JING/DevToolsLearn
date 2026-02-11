import WebSocket from 'ws';
import { Protocol } from 'devtools-protocol';

// Generic CDP message wrapper for WebSocket communication
interface CDPMessage {
  id?: number;
  method?: string;
  params?: any;
  result?: any;
  error?: { code: number; message: string; data?: any };
}

// Callback types for breakpoint events
export interface BreakpointHitCallback {
  (callFrames: Protocol.Debugger.CallFrame[], reason: string, hitBreakpoints?: string[]): Promise<void>;
}

export interface CompletionCallback {
  (): void;
}

export interface WasmLocalVariable {
  name: string;
  value: any;
  type: string;
}

export class DevToolsClient {
  private ws: WebSocket | null = null;
  private messageId = 1;
  private pendingMessages = new Map<number, { resolve: Function; reject: Function }>();
  private wasmBreakpointId: string | null = null;
  private breakpointCallback: BreakpointHitCallback | null = null;
  private completionCallback: CompletionCallback | null = null;
  private wasmBreakpointHitCount = 0;

  /**
   * Set a callback that will be called when a breakpoint is hit
   */
  setBreakpointCallback(callback: BreakpointHitCallback): void {
    this.breakpointCallback = callback;
  }

  /**
   * Set a callback that will be called when WASM debugging is completed
   */
  setCompletionCallback(callback: CompletionCallback): void {
    this.completionCallback = callback;
  }

  /**
   * Wait for WASM debugging to complete
   */
  async waitForCompletion(timeoutMs: number = 30000): Promise<void> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`Debugging session timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.setCompletionCallback(() => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }

  /**
   * Initialize the DevTools client by enabling required debugging domains
   */
  async initialize(): Promise<void> {
    console.log('Initializing DevTools debugging domains...');
    
    // Enable debugging domains
    await this.sendCommand('Runtime.enable');
    await this.sendCommand('Debugger.enable');
    await this.sendCommand('Debugger.setBreakpointsActive', { active: true });
    
    // Pre-set WASM breakpoint by URL pattern (this will be activated when the module loads)
    try {
      const wasmBreakpoint = await this.sendCommand('Debugger.setBreakpointByUrl', {
        urlRegex: 'wasm://wasm/.*',
        lineNumber: 0,
        columnNumber: 47  // Bytecode offset where local variables have values
      });
      this.wasmBreakpointId = wasmBreakpoint.breakpointId;
      console.log('Pre-set WASM breakpoint by URL regex:', wasmBreakpoint);
    } catch (error) {
      console.log('Could not pre-set WASM breakpoint by URL regex:', error);
    }
    
    console.log('DevTools client ready, resuming execution...');
    await this.sendCommand('Runtime.runIfWaitingForDebugger');
  }

  async connect(wsUrl: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(wsUrl);
      
      this.ws.on('open', () => {
        console.log('Connected to DevTools');
        resolve();
      });

      this.ws.on('error', (error) => {
        console.error('WebSocket error:', error);
        reject(error);
      });

      this.ws.on('message', (data) => {
        const message: CDPMessage = JSON.parse(data.toString());
        
        if (message.id && this.pendingMessages.has(message.id)) {
          const { resolve, reject } = this.pendingMessages.get(message.id)!;
          this.pendingMessages.delete(message.id);
          
          if (message.error) {
            reject(new Error(message.error.message));
          } else {
            resolve(message.result);
          }
        } else if (message.method) {
          this.handleEvent(message);
        }
      });
    });
  }

  private handleEvent(message: CDPMessage): void {
    if (message.method === 'Debugger.paused') {
      this.handlePaused(message.params as Protocol.Debugger.PausedEvent);
    } else if (message.method === 'Debugger.scriptParsed') {
      const scriptParams = message.params as Protocol.Debugger.ScriptParsedEvent;
      if (scriptParams?.scriptLanguage === 'WebAssembly' && scriptParams?.url?.includes('wasm')) {
        console.log('WASM module loaded:', scriptParams.url);
        // Breakpoint should already be set by URL regex
      }
    } else if (message.method === 'Debugger.resumed') {
      console.log('Execution resumed');
    }
  }

  /**
   * Extract WASM local variables from call frames
   */

  private async handlePaused(params: Protocol.Debugger.PausedEvent): Promise<void> {
    console.log('\n=== DEBUGGER PAUSED ===');
    
    const topFrame = params.callFrames[0];
    console.log(`Paused in: ${topFrame.functionName || 'anonymous'} at ${topFrame.url}:${topFrame.location.lineNumber + 1}`);
    console.log(`Reason: ${params.reason}, Hit breakpoints: ${JSON.stringify(params.hitBreakpoints)}`);
    
    // Check if we're in WASM function (either by hitting WASM breakpoint or being in WASM context)
    if (topFrame.functionName === '$foo' || (topFrame.url && topFrame.url.includes('wasm'))) {
      console.log('\n*** AT WASM BREAKPOINT - INSPECTING LOCAL VARIABLES ***');
      
      this.wasmBreakpointHitCount++;
      
      // Call the callback if registered
      if (this.breakpointCallback) {
        await this.breakpointCallback(params.callFrames, params.reason, params.hitBreakpoints);
      } else {
        // Default behavior - inspect
        await this.inspectWasmLocalVariables(params.callFrames);
        console.log('WASM debugging completed! Resuming execution...');
      }
      
      // Always resume execution after callback/inspection
      await this.sendCommand('Debugger.resume');
      
      // Mark WASM debugging as completed after the first hit (since we hit at the right offset with values)
      if (this.wasmBreakpointHitCount >= 1) {
        console.log('WASM debugging session completed successfully!');
        
        // Call completion callback if set
        if (this.completionCallback) {
          this.completionCallback();
        }
      }
      
      return;
    }
    
    // If we're not in our target location yet, continue
    console.log('Not in target location yet, continuing...');
    await this.sendCommand('Debugger.resume');
  }

  /**
   * Extract WASM local variables from call frames
   */
  async extractWasmLocalVariables(callFrames: Protocol.Debugger.CallFrame[]): Promise<WasmLocalVariable[]> {
    const wasmFrame = callFrames.find(frame => 
      frame.functionName === '$foo' || (frame.url && frame.url.includes('wasm'))
    );
    
    if (!wasmFrame) {
      return [];
    }

    const localVariables: WasmLocalVariable[] = [];

    // Inspect the local scope directly using Runtime.getProperties
    if (wasmFrame.scopeChain && wasmFrame.scopeChain.length > 0) {
      for (const scope of wasmFrame.scopeChain) {
        if (scope.type === 'local' && scope.object?.objectId) {
          try {
            // Use Runtime.getProperties exactly like Chrome DevTools
            const properties = await this.sendCommand('Runtime.getProperties', {
              objectId: scope.object.objectId,
              ownProperties: true
            });
            
            if (properties.result && properties.result.length > 0) {
              for (const prop of properties.result) {
                // WASM local variables typically start with $var or are numeric
                if (prop.name.startsWith('$var') || prop.name.match(/^\d+$/)) {
                  let value = 'undefined';
                  let type = prop.value?.description || prop.value?.type || 'unknown';
                  
                  // Handle WASM value objects (subtype: "wasmvalue")
                  if (prop.value?.subtype === 'wasmvalue' && prop.value?.objectId) {
                    try {
                      // Get the actual value from the WASM value object
                      const wasmValueProps = await this.sendCommand('Runtime.getProperties', {
                        objectId: prop.value.objectId,
                        ownProperties: true
                      });
                      
                      if (wasmValueProps.result && wasmValueProps.result.length > 0) {
                        // Look for the actual value property
                        for (const wasmProp of wasmValueProps.result) {
                          if (wasmProp.name === 'value' || wasmProp.name === '0') {
                            value = wasmProp.value?.value !== undefined ? wasmProp.value.value : wasmProp.value?.description;
                            break;
                          }
                        }
                      }
                    } catch (e) {
                      console.log(`Failed to get WASM value for ${prop.name}: ${e}`);
                    }
                  } else if (prop.value?.value !== undefined) {
                    value = prop.value.value;
                  } else if (prop.value?.description) {
                    value = prop.value.description;
                  }
                  
                  localVariables.push({
                    name: prop.name,
                    value: value,
                    type: type
                  });
                }
              }
            }
          } catch (error) {
            console.log(`Error reading local scope: ${error instanceof Error ? error.message : String(error)}`);
          }
          
          break; // Only process the local scope
        }
      }
    }
    
    return localVariables;
  }

  private async inspectWasmLocalVariables(callFrames: Protocol.Debugger.CallFrame[]): Promise<void> {
    console.log('\n=== WASM LOCAL VARIABLE INSPECTION ===');
    
    const wasmFrame = callFrames.find(frame => 
      frame.functionName === '$foo' || (frame.url && frame.url.includes('wasm'))
    );
    
    if (wasmFrame) {
      console.log(`WASM Function Info:`);
      console.log(`  Function Name: ${wasmFrame.functionName}`);
      console.log(`  Function Location: ${JSON.stringify(wasmFrame.functionLocation)}`);
      console.log(`  Current Location: ${JSON.stringify(wasmFrame.location)}`);
      console.log(`  Script ID: ${wasmFrame.location.scriptId}`);
      
      // The function location's columnNumber often indicates the function index/offset in the module
      if (wasmFrame.functionLocation && wasmFrame.functionLocation.columnNumber !== undefined) {
        console.log(`  Function Start Offset: 0x${wasmFrame.functionLocation.columnNumber.toString(16)}`);
      }
      if (wasmFrame.location.columnNumber !== undefined) {
        console.log(`  Current Bytecode Offset: 0x${wasmFrame.location.columnNumber.toString(16)}`);
      }
    }
    
    const localVariables = await this.extractWasmLocalVariables(callFrames);
    
    if (localVariables.length > 0) {
      console.log(`Found ${localVariables.length} local variables:`);
      for (const localVar of localVariables) {
        console.log(`  LOCAL ${localVar.name} = ${localVar.value} (${localVar.type})`);
      }
    } else {
      console.log('No WASM local variables found');
    }
    
    console.log('=== END WASM INSPECTION ===\n');
  }

  async sendCommand(method: string, params?: any): Promise<any> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket not connected');
    }
    
    return new Promise((resolve, reject) => {
      const id = this.messageId++;
      const message = { id, method, params };
      
      this.pendingMessages.set(id, { resolve, reject });
      this.ws!.send(JSON.stringify(message));
    });
  }

  async close(): Promise<void> {
    if (this.ws) {
      this.ws.close();
    }
  }
}
