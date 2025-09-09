import fetch from 'node-fetch';

// DevTools endpoint interface for the /json endpoint
export interface DevToolsEndpoint {
  description: string;
  devtoolsFrontendUrl: string;
  id: string;
  title: string;
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

export class DevToolsEndpointManager {
  private maxRetries: number;
  private retryDelay: number;

  constructor(maxRetries: number = 5, retryDelay: number = 1000) {
    this.maxRetries = maxRetries;
    this.retryDelay = retryDelay;
  }

  async getDevToolsEndpoints(port: number): Promise<DevToolsEndpoint[]> {
    for (let i = 0; i < this.maxRetries; i++) {
      try {
        console.log(`Attempting to connect to DevTools on port ${port} (attempt ${i + 1}/${this.maxRetries})...`);
        const response = await fetch(`http://localhost:${port}/json`);
        
        if (response.ok) {
          const endpoints = await response.json() as DevToolsEndpoint[];
          console.log(`Found ${endpoints.length} DevTools endpoints`);
          return endpoints;
        } else {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
      } catch (error) {
        console.log(`Attempt ${i + 1} failed:`, error instanceof Error ? error.message : String(error));
        
        if (i < this.maxRetries - 1) {
          console.log(`Retrying in ${this.retryDelay}ms...`);
          await new Promise(resolve => setTimeout(resolve, this.retryDelay));
        }
      }
    }
    
    throw new Error(`Failed to connect to DevTools after ${this.maxRetries} attempts`);
  }

  /**
   * Get the first available DevTools endpoint for debugging
   */
  async getFirstEndpoint(port: number): Promise<DevToolsEndpoint> {
    const endpoints = await this.getDevToolsEndpoints(port);
    
    if (endpoints.length === 0) {
      throw new Error('No DevTools endpoints found');
    }
    
    return endpoints[0];
  }
}
