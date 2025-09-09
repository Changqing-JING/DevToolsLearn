import { spawn, ChildProcess } from 'child_process';
import path from 'path';

export interface NodeProcessInfo {
  process: ChildProcess;
  port: number;
}

export class NodeProcessManager {
  private defaultPort: number;
  private demoPath: string;

  constructor(defaultPort: number = 9233, demoPath?: string) {
    this.defaultPort = defaultPort;
    this.demoPath = demoPath || path.join(process.cwd(), 'demo/demo.js');
  }

  async launchNodeWithDevTools(port?: number): Promise<NodeProcessInfo> {
    const targetPort = port || this.defaultPort;
    
    console.log('Launching Node.js with DevTools...');
    console.log('Demo path:', this.demoPath);
    
    try {
      console.log(`Trying port ${targetPort}...`);
      
      const nodeProcess = spawn('node', [
        `--inspect-brk=${targetPort}`,
        this.demoPath
      ], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      nodeProcess.stdout?.on('data', (data) => {
        console.log('Demo output:', data.toString().trim());
      });

      nodeProcess.stderr?.on('data', (data) => {
        const output = data.toString().trim();
        if (output.includes('address already in use')) {
          console.log(`Port ${targetPort} is in use, trying next port...`);
          nodeProcess.kill();
          return;
        }
        if (!output.includes('Debugger listening') && !output.includes('Debugger attached') && !output.includes('Waiting for the debugger')) {
          console.log('Demo stderr:', output);
        }
      });

      // Wait a bit to see if the process starts successfully
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      // Check if process is still running (not killed due to port conflict)
      if (!nodeProcess.killed && nodeProcess.exitCode === null) {
        console.log(`Successfully started on port ${targetPort}`);
        return { process: nodeProcess, port: targetPort };
      }
    } catch (error) {
      console.log(`Failed to start on port ${targetPort}:`, error);
    }
    
    throw new Error(`Could not start Node.js process on port ${targetPort}`);
  }

  /**
   * Safely terminate a Node.js process
   */
  static terminateProcess(nodeProcess: ChildProcess): void {
    if (nodeProcess && !nodeProcess.killed) {
      console.log('Terminating Node.js process...');
      nodeProcess.kill();
    }
  }
}
