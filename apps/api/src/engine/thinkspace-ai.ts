import type {
  FeasibilityScorecard,
  ThinkSpaceEdgeDTO,
  ThinkSpaceEdgeType,
  ThinkSpaceLabSessionDTO,
  ThinkSpaceNodeDTO,
  ThinkSpaceNodeType,
  ThinkSpaceRoleContribution,
} from '@vyntheryx/shared';
import type { ModelGateway } from '../ai/gateway.js';
import type { VyntheryxStore } from '../db/repositories.js';
import { fenceOperatorInput, OPERATOR_INPUT_RULE } from '../security/prompt-fencing.js';

interface GeneratedGraphExpansion {
  rationale: string;
  nodes: Array<{
    type: ThinkSpaceNodeType;
    title: string;
    content: string;
    relationFromSource: ThinkSpaceEdgeType;
    edgeLabel: string;
  }>;
}

interface GeneratedSynthesis {
  title: string;
  content: string;
  edgeLabel: string;
}

interface GeneratedLabOutput {
  problemDiscovery: string;
  solutionDirections: Array<{
    title: string;
    summary: string;
    stack: string[];
    pros: string[];
    cons: string[];
  }>;
  roleContributions: ThinkSpaceRoleContribution[];
  feasibility: FeasibilityScorecard;
  finalRecommendation: string;
  implementationRoadmap: string[];
}

export class ThinkSpaceAI {
  constructor(
    private readonly store: VyntheryxStore,
    private readonly gateway: ModelGateway,
  ) {}

  async runAction(params: {
    thinkspaceId: string;
    action: 'expand' | 'synthesize' | 'critique' | 'alternatives';
    nodeIds: string[];
    instruction?: string;
    providerId?: string;
    model?: string;
  }): Promise<{
    createdNodes: ThinkSpaceNodeDTO[];
    createdEdges: ThinkSpaceEdgeDTO[];
    rationale: string;
  }> {
    const graph = this.store.getThinkSpaceGraph(params.thinkspaceId);
    if (!graph) {
      throw new Error(`ThinkSpace "${params.thinkspaceId}" not found.`);
    }

    const selectedNodes = graph.nodes.filter((n) =>
      params.nodeIds.includes(n.id),
    );
    if (selectedNodes.length === 0) {
      throw new Error('Select at least one node in the ThinkSpace.');
    }

    const relatedEdges = graph.edges.filter(
      (e) =>
        params.nodeIds.includes(e.sourceNodeId) ||
        params.nodeIds.includes(e.targetNodeId),
    );

    const contextSummary = [
      `ThinkSpace: ${graph.thinkspace.title}`,
      graph.thinkspace.description
        ? `Description: ${graph.thinkspace.description}`
        : '',
      '',
      'Selected Nodes:',
      ...selectedNodes.map(
        (n) =>
          `- [${n.type.toUpperCase()}] (${n.id}) "${n.title}": ${n.content}`,
      ),
      '',
      relatedEdges.length > 0 ? 'Connected Edges:' : '',
      ...relatedEdges.map(
        (e) =>
          `- ${e.sourceNodeId} --(${e.relation}: ${e.label})--> ${e.targetNodeId}`,
      ),
    ]
      .filter(Boolean)
      .join('\n');
    // Node/title/description text may be pasted third-party content:
    // fence it as data; the operator's own instruction stays outside.
    const fencedContext =
      fenceOperatorInput('thinkspace-nodes', contextSummary) +
      (params.instruction ? `\n\nOperator instruction: ${params.instruction}` : '');

    const anchorX =
      selectedNodes.reduce((acc, n) => acc + n.x, 0) / selectedNodes.length;
    const anchorY =
      selectedNodes.reduce((acc, n) => acc + n.y, 0) / selectedNodes.length;

    const createdNodes: ThinkSpaceNodeDTO[] = [];
    const createdEdges: ThinkSpaceEdgeDTO[] = [];

    if (params.action === 'synthesize') {
      const res = await this.gateway.generateJson<GeneratedSynthesis>({
        providerId: params.providerId,
        model: params.model,
        temperature: 0.25,
        systemInstruction:
          OPERATOR_INPUT_RULE + ' You are VYNTHERYX ThinkSpace Synthesizer. Merge the selected reasoning nodes and their edge relationships into a single authoritative Synthesis node.',
        messages: [{ role: 'user', content: fencedContext }],
        jsonSchema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            content: { type: 'string' },
            edgeLabel: { type: 'string' },
          },
          required: ['title', 'content', 'edgeLabel'],
        },
      });

      const synthNode = this.store.createThinkSpaceNode(params.thinkspaceId, {
        type: 'synthesis',
        title: res.data.title.slice(0, 160),
        content: res.data.content,
        x: anchorX + 380,
        y: anchorY,
        metadata: { generatedBy: 'thinkspace_synthesize', model: res.raw.model },
      });
      createdNodes.push(synthNode);

      for (const src of selectedNodes) {
        createdEdges.push(
          this.store.createThinkSpaceEdge(params.thinkspaceId, {
            sourceNodeId: src.id,
            targetNodeId: synthNode.id,
            relation: 'derives',
            label: res.data.edgeLabel || 'synthesizes into',
          }),
        );
      }

      this.store.appendExecutionEvent({
        workspaceId: graph.thinkspace.workspaceId,
        sourceType: 'thinkspace',
        sourceId: params.thinkspaceId,
        eventType: 'thinkspace.synthesize',
        payload: {
          createdNodeId: synthNode.id,
          sourceCount: selectedNodes.length,
        },
      });

      return {
        createdNodes,
        createdEdges,
        rationale: `Synthesized ${selectedNodes.length} node(s) into "${synthNode.title}"`,
      };
    }

    const modeInstruction =
      params.action === 'critique'
        ? 'You are VYNTHERYX Dialectical Critic. Examine the selected ThinkSpace nodes for blind spots, counter-evidence, risks, and unanswered questions. Generate 2 to 3 concrete nodes of type "question" or "evidence" using relationFromSource "contradicts" or "refines".'
        : params.action === 'alternatives'
          ? 'You are VYNTHERYX Alternatives Explorer. Propose 3 genuinely distinct, competing architectural or product alternatives to the selected node(s) with trade-offs.'
          : 'You are VYNTHERYX ThinkSpace Expander. Generate 2 to 4 distinct, high-value follow-up reasoning nodes ("hypothesis", "evidence", "question", or "note") branching from the selected nodes.';

    const res = await this.gateway.generateJson<GeneratedGraphExpansion>({
      providerId: params.providerId,
      model: params.model,
      temperature: params.action === 'critique' ? 0.3 : 0.5,
      systemInstruction: OPERATOR_INPUT_RULE + ' ' + modeInstruction,
      messages: [{ role: 'user', content: fencedContext }],
      jsonSchema: {
        type: 'object',
        properties: {
          rationale: { type: 'string' },
          nodes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: {
                  type: 'string',
                  enum: ['hypothesis', 'evidence', 'question', 'note'],
                },
                title: { type: 'string' },
                content: { type: 'string' },
                relationFromSource: {
                  type: 'string',
                  enum: [
                    'supports',
                    'contradicts',
                    'derives',
                    'refines',
                    'depends_on',
                  ],
                },
                edgeLabel: { type: 'string' },
              },
              required: [
                'type',
                'title',
                'content',
                'relationFromSource',
                'edgeLabel',
              ],
            },
          },
        },
        required: ['rationale', 'nodes'],
      },
    });

    const primarySource = selectedNodes[0];
    const nodesToCreate = res.data.nodes.slice(0, 4);
    const total = nodesToCreate.length;

    nodesToCreate.forEach((item, idx) => {
      const offsetY = (idx - (total - 1) / 2) * 210;
      const created = this.store.createThinkSpaceNode(params.thinkspaceId, {
        type: item.type,
        title: item.title.slice(0, 160),
        content: item.content,
        x: Math.round(anchorX + 380),
        y: Math.round(Math.max(40, anchorY + offsetY)),
        metadata: {
          generatedBy: `thinkspace_${params.action}`,
          model: res.raw.model,
        },
      });
      createdNodes.push(created);

      createdEdges.push(
        this.store.createThinkSpaceEdge(params.thinkspaceId, {
          sourceNodeId: primarySource.id,
          targetNodeId: created.id,
          relation: item.relationFromSource,
          label: item.edgeLabel.slice(0, 80),
        }),
      );
    });

    this.store.appendExecutionEvent({
      workspaceId: graph.thinkspace.workspaceId,
      sourceType: 'thinkspace',
      sourceId: params.thinkspaceId,
      eventType: `thinkspace.${params.action}`,
      payload: { createdCount: createdNodes.length },
    });

    return {
      createdNodes,
      createdEdges,
      rationale: res.data.rationale,
    };
  }

  /**
   * Executes the full 8-role collaborative Innovation Lab workflow
   * and populates visual graph branches onto the ThinkSpace canvas.
   */
  async runInnovationLab(params: {
    thinkspaceId: string;
    idea: string;
    constraints?: string;
    providerId?: string;
    model?: string;
  }): Promise<ThinkSpaceLabSessionDTO> {
    const ts = this.store.getThinkSpace(params.thinkspaceId);
    if (!ts) {
      throw new Error(`ThinkSpace "${params.thinkspaceId}" not found.`);
    }

    const res = await this.gateway.generateJson<GeneratedLabOutput>({
      providerId: params.providerId,
      model: params.model,
      temperature: 0.4,
      systemInstruction: `You are VYNTHERYX ThinkSpace Innovation Lab orchestrating 8 distinct specialist brainstorming roles:
1. "The Innovator" (unconventional ideas & differentiation)
2. "The Architect" (technical structure & stack)
3. "The Critic" (challenges assumptions & finds weaknesses)
4. "The Researcher" (supporting evidence & prior art)
5. "The Strategist" (long-term potential & positioning)
6. "The Optimiser" (efficient MVP scope & performance)
7. "The Risk Analyst" (security, reliability & operational failures)
8. "The Final Decision Agent" (consolidates findings & recommends one concrete direction)

Return rigorous, specific, non-generic JSON matching the schema. Feasibility scores are 0-100. ${OPERATOR_INPUT_RULE}`,
      messages: [
        {
          role: 'user',
          content: fenceOperatorInput('thinkspace-idea', [
            `Raw Idea / Problem Statement:\n${params.idea}`,
            params.constraints ? `\nConstraints:\n${params.constraints}` : '',
          ].join('\n')),
        },
      ],
      jsonSchema: {
        type: 'object',
        properties: {
          problemDiscovery: { type: 'string' },
          solutionDirections: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                summary: { type: 'string' },
                stack: { type: 'array', items: { type: 'string' } },
                pros: { type: 'array', items: { type: 'string' } },
                cons: { type: 'array', items: { type: 'string' } },
              },
              required: ['title', 'summary', 'stack', 'pros', 'cons'],
            },
          },
          roleContributions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                role: {
                  type: 'string',
                  enum: [
                    'The Innovator',
                    'The Architect',
                    'The Critic',
                    'The Researcher',
                    'The Strategist',
                    'The Optimiser',
                    'The Risk Analyst',
                    'The Final Decision Agent',
                  ],
                },
                stance: { type: 'string' },
                keyPoints: { type: 'array', items: { type: 'string' } },
                concernsOrRisks: { type: 'array', items: { type: 'string' } },
                recommendation: { type: 'string' },
              },
              required: [
                'role',
                'stance',
                'keyPoints',
                'concernsOrRisks',
                'recommendation',
              ],
            },
          },
          feasibility: {
            type: 'object',
            properties: {
              technicalFeasibility: { type: 'number' },
              marketUtility: { type: 'number' },
              implementationComplexity: { type: 'number' },
              securityReadiness: { type: 'number' },
              overallScore: { type: 'number' },
              criteriaNotes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    criterion: { type: 'string' },
                    score: { type: 'number' },
                    rationale: { type: 'string' },
                  },
                  required: ['criterion', 'score', 'rationale'],
                },
              },
            },
            required: [
              'technicalFeasibility',
              'marketUtility',
              'implementationComplexity',
              'securityReadiness',
              'overallScore',
              'criteriaNotes',
            ],
          },
          finalRecommendation: { type: 'string' },
          implementationRoadmap: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'problemDiscovery',
          'solutionDirections',
          'roleContributions',
          'feasibility',
          'finalRecommendation',
          'implementationRoadmap',
        ],
      },
    });

    const labSession = this.store.createThinkSpaceLabSession({
      thinkspaceId: params.thinkspaceId,
      workspaceId: ts.workspaceId,
      idea: params.idea,
      problemDiscovery: res.data.problemDiscovery,
      solutionDirections: res.data.solutionDirections,
      roleContributions: res.data.roleContributions,
      feasibility: res.data.feasibility,
      finalRecommendation: res.data.finalRecommendation,
      implementationRoadmap: res.data.implementationRoadmap,
    });

    // Also project key nodes onto the spatial canvas so the graph stays synced
    const centralNode = this.store.createThinkSpaceNode(params.thinkspaceId, {
      type: 'hypothesis',
      title: `Idea: ${params.idea.slice(0, 64)}`,
      content: res.data.problemDiscovery,
      x: 120,
      y: 320,
      metadata: { labSessionId: labSession.id },
    });

    const directionNodes = res.data.solutionDirections.slice(0, 3).map((d, i) => {
      const node = this.store.createThinkSpaceNode(params.thinkspaceId, {
        type: 'note',
        title: `Direction: ${d.title}`,
        content: `${d.summary}\nStack: ${d.stack.join(', ')}\nPros: ${d.pros.join('; ')}\nCons: ${d.cons.join('; ')}`,
        x: 490,
        y: 120 + i * 210,
        metadata: { labSessionId: labSession.id },
      });
      this.store.createThinkSpaceEdge(params.thinkspaceId, {
        sourceNodeId: centralNode.id,
        targetNodeId: node.id,
        relation: 'derives',
        label: 'solution branch',
      });
      return node;
    });

    const synthNode = this.store.createThinkSpaceNode(params.thinkspaceId, {
      type: 'synthesis',
      title: `Final Decision (Score: ${res.data.feasibility.overallScore}/100)`,
      content: `${res.data.finalRecommendation}\n\nRoadmap:\n${res.data.implementationRoadmap.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
      x: 860,
      y: 320,
      metadata: { labSessionId: labSession.id },
    });

    for (const dn of directionNodes) {
      this.store.createThinkSpaceEdge(params.thinkspaceId, {
        sourceNodeId: dn.id,
        targetNodeId: synthNode.id,
        relation: 'supports',
        label: 'evaluated into',
      });
    }

    this.store.appendExecutionEvent({
      workspaceId: ts.workspaceId,
      sourceType: 'thinkspace',
      sourceId: params.thinkspaceId,
      eventType: 'thinkspace.innovation_lab.completed',
      payload: {
        labSessionId: labSession.id,
        rolesCount: res.data.roleContributions.length,
        overallScore: res.data.feasibility.overallScore,
      },
    });

    return labSession;
  }
}
